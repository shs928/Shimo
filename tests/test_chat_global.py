"""首页统一全库检索，来自不同文件夹的相关笔记均可进入回答。"""
import json

import pytest


@pytest.mark.parametrize('legacy_scope', [None, 'research'])
def test_global_chat_includes_notes_from_different_folders(client, monkeypatch, legacy_scope):
    import app.routers.chat as chat

    for path in ['research/a.md', 'projects/b.md']:
        response = client.post('/api/v1/files', json={
            'path': path, 'type': 'file', 'initial_content': '# Notes\n\nglobalword',
        })
        assert response.status_code == 200
    client.post('/api/v1/ai/config', json={
        'enabled': True,
        'providers': [{'id': 'test', 'name': 'Test', 'base_url': 'https://example.com/v1', 'api_key': 'test'}],
        'chat': {'provider_id': 'test', 'model': 'test-model'},
    })
    observed = []

    def fake_stream(_config, messages, **_kwargs):
        observed.extend(messages)
        yield 'Global answer [1] [2]'

    monkeypatch.setattr(chat, 'stream_chat', fake_stream)
    payload = {'message': 'globalword'}
    if legacy_scope is not None:
        # 旧客户端缓存的范围字段同样不能再限制检索。
        payload['directory'] = legacy_scope
    response = client.post('/api/v1/ai/chat', json=payload)
    assert response.status_code == 200
    events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith('data: ')]
    sources = next(event['sources'] for event in events if event['type'] == 'done')
    assert {source['path'] for source in sources} == {'research/a.md', 'projects/b.md'}
    assert 'research/a.md' in observed[1]['content']
    assert 'projects/b.md' in observed[1]['content']
