/* 网页游戏访问计数器 · CloudBase PostgreSQL REST
 * 用法：在每个游戏 HTML 的 </body> 前加一行 <script src="...game-visits.js"></script>
 * 自动记录一次访问（同标签页只记一次，刷新不重复）；看板页调用 window.GameVisits.showStats(el)
 */
(function (global) {
  'use strict';
  var ENV = 'central-tarsier-d0f203jsb0a65553';
  var KEY = 'eyJhbGciOiJSUzI1NiIsImtpZCI6ImVlMDY2ZGNlLTUwOTktNDBjYS05MTI4LTQ2YjYyMjk0ZGU0NyJ9.eyJpc3MiOiJodHRwczovL2NlbnRyYWwtdGFyc2llci1kMGYyMDNqc2IwYTY1NTUzLmFwLXNoYW5naGFpLnRjYi1hcGkudGVuY2VudGNsb3VkYXBpLmNvbSIsInN1YiI6ImFub24iLCJhdWQiOiJjZW50cmFsLXRhcnNpZXItZDBmMjAzanNiMGE2NTU1MyIsImV4cCI6NDEwMTQ2MTg0MCwiaWF0IjoxNzk3Nzc4NjQwLCJub25jZSI6IklFaWNWSGVHUnMtTTcwNFNWZ3EyY3ciLCJhdF9oYXNoIjoiSUVpY1ZIZUdScy1NNzA0U1ZncTJjdyIsIm5hbWUiOiJBbm9ueW1vdXMiLCJzY29wZSI6ImFub255bW91cyIsInByb2plY3RfaWQiOiJjZW50cmFsLXRhcnNpZXItZDBmMjAzanNiMGE2NTU1MyIsIm1ldGEiOnsicGxhdGZvcm0iOiJQdWJsaXNoYWJsZUtleSJ9LCJyb2xlIjoiYW5vbiIsImlzX2Fub255bW91cyI6dHJ1ZSwiYXBwX21ldGFkYXRhIjp7InByb3ZpZGVyIjoiYW5vbnltb3VzIiwicHJvdmlkZXJzIjpbImFub255bW91cyJdfSwidXNlcl9tZXRhZGF0YSI6eyJuYW1lIjoiQW5vbnltb3VzIn0sInVzZXJfdHlwZSI6IiIsImNsaWVudF90eXBlIjoiY2xpZW50X3VzZXIiLCJpc19zeXN0ZW1fYWRtaW4iOmZhbHNlfQ.NAuL-2ViaVf68ACj8TbotD6gH7Smz3OUCqUTqegeAABMN-a8jeHNC9NFRQ-z1asWkbZuMlQR1uZONMcQb3NZAgW_TLmaUh66S3twZtzW8_xe11Um2THkfv8ZTwVgZvYrzt_7SFEtwAkGKGp5WygqZY_5n0kRrmHeIiF5zXle5h0OaSe6JGs6bon3v8jD-IqxtRrXlAmUO6O6Gw9MnGlj6QAOW2zzuKN62HZO6KZo-hLRCM5eVRJNSAv-SitRk1buZqr3WrZpkwKkqEoIpaOyAOqRkmOsgR5gmd4jFMkKFIQiTqmyWSetyXffwx6dnuoKjVAQ4prwBlRSEK4ybFHkdw';
  var REST = 'https://' + ENV + '.api.tcloudbasegateway.com/v1/rdb/rest/game_visits';
  var GAMES = {
    'langtons-ant': '兰顿蚂蚁',
    'maze-hunter': '蛟龙大战',
    'multiplication-king': '乘法格斗王'
  };

  function detectGame() {
    var p = global.location ? global.location.pathname.toLowerCase() : '';
    if (p.indexOf('langtons-ant') >= 0) return 'langtons-ant';
    if (p.indexOf('maze-hunter') >= 0) return 'maze-hunter';
    if (p.indexOf('multiplication-king') >= 0) return 'multiplication-king';
    return '';
  }

  function track() {
    var game = detectGame();
    if (!game) return;
    try {
      var key = 'gv_' + game;
      if (global.sessionStorage && global.sessionStorage.getItem(key)) return;
      var body = {
        game: game,
        page: global.location ? global.location.href.slice(0, 256) : '',
        referrer: global.document && global.document.referrer ? global.document.referrer.slice(0, 256) : ''
      };
      var xhr = new XMLHttpRequest();
      xhr.open('POST', REST, true);
      xhr.setRequestHeader('Authorization', 'Bearer ' + KEY);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onreadystatechange = function () {
        if (xhr.readyState === 4 && xhr.status >= 200 && xhr.status < 300) {
          try { global.sessionStorage.setItem(key, '1'); } catch (e) {}
        }
      };
      xhr.send(JSON.stringify(body));
    } catch (e) {}
  }

  function showStats(el, days) {
    days = days || 14;
    if (!el) return;
    var since = new Date(Date.now() - days * 86400000).toISOString();
    var url = REST + '?select=game,visited_at&visited_at=gte.' + encodeURIComponent(since) + '&order=visited_at.asc&limit=10000';
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.setRequestHeader('Authorization', 'Bearer ' + KEY);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status < 200 || xhr.status >= 300) {
        el.innerHTML = '<div style="color:#ff9aaa">读取失败：HTTP ' + xhr.status + '</div>';
        return;
      }
      var rows;
      try { rows = JSON.parse(xhr.responseText); } catch (e) { rows = []; }
      el.innerHTML = renderStats(rows, days);
    };
    xhr.send();
  }

  function renderStats(rows, days) {
    var games = Object.keys(GAMES);
    var colors = { 'langtons-ant': '#8affdc', 'maze-hunter': '#ffd45c', 'multiplication-king': '#ff9aaa' };
    var buckets = [];
    var map = {};
    var i;
    for (i = days - 1; i >= 0; i--) {
      var d = new Date(Date.now() - i * 86400000);
      var key = new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10);
      buckets.push(key);
      map[key] = {};
    }
    var totals = {};
    games.forEach(function (g) { totals[g] = 0; });
    (rows || []).forEach(function (r) {
      var g = r.game;
      if (!map[g] && games.indexOf(g) < 0) return;
      var d = new Date(r.visited_at);
      var key = new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10);
      if (map[key]) {
        map[key][g] = (map[key][g] || 0) + 1;
        if (games.indexOf(g) >= 0) totals[g]++;
      }
    });
    var max = 1;
    buckets.forEach(function (k) {
      games.forEach(function (g) { if ((map[k][g] || 0) > max) max = map[k][g]; });
    });
    var html = '<div style="font:14px/1.6 Microsoft YaHei,sans-serif;color:#cbe9e2">';
    html += '<div style="margin-bottom:10px">近 ' + days + ' 天访问量（总：';
    games.forEach(function (g, idx) {
      html += (idx ? ' · ' : '') + GAMES[g] + ' <b style="color:' + colors[g] + '">' + totals[g] + '</b>';
    });
    html += '）</div><div style="display:flex;gap:2px;align-items:flex-end;height:180px;border-bottom:1px solid #2a4a55">';
    buckets.forEach(function (k) {
      html += '<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%" title="' + k + '">';
      games.forEach(function (g) {
        var v = map[k][g] || 0;
        var h = Math.max(0, Math.round(v / max * 100));
        html += '<div style="height:' + h + '%;background:' + colors[g] + ';opacity:' + (v ? 0.9 : 0.08) + '" title="' + GAMES[g] + ' ' + k + ': ' + v + '"></div>';
      });
      html += '</div>';
    });
    html += '</div><div style="display:flex;gap:2px;margin-top:3px;font-size:9px;color:#557982">';
    buckets.forEach(function (k) { html += '<div style="flex:1;text-align:center">' + k.slice(5) + '</div>'; });
    html += '</div></div>';
    return html;
  }

  global.GameVisits = { track: track, showStats: showStats, detectGame: detectGame };
  if (global.document && detectGame()) track();
})(typeof window !== 'undefined' ? window : this);
