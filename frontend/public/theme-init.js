// 主题预置：在应用挂载前写入 data-theme，避免首帧闪旧色
(function () {
  try {
    var m = localStorage.getItem('shimo:theme');
    if (m !== 'daylight' && m !== 'midnight') {
      m = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'midnight' : 'daylight';
    }
    document.documentElement.dataset.theme = m;
  } catch (e) {
    document.documentElement.dataset.theme = 'daylight';
  }
})();
