/*
 * Player da TV — Mercearia Bravox.
 * ES5 puro (sem let/const, arrow functions, Promise ou fetch) para rodar no
 * navegador da Philco PTV32N5SE10HVA. Duas camadas no máximo.
 */
(function (root) {
  'use strict';

  var POLL_MS = 30000;
  var REQUEST_TIMEOUT_MS = 10000;
  var MAX_FAILURES = 3;
  var FAILURE_RESET_MS = 120000;
  var WATCHDOG_MS = 1000;
  var BUTTON_VISIBLE_MS = 15000;

  /** Lê ISO 8601 sem depender do Date.parse de navegadores antigos. */
  function parseIso(text) {
    if (!text) return NaN;
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|([+-])(\d{2}):?(\d{2}))?$/.exec(text);
    if (!m) return NaN;
    var ms = m[7] ? Math.round(Number('0.' + m[7]) * 1000) : 0;
    var t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0, ms);
    if (m[9]) {
      var off = (+m[10] * 60 + +m[11]) * 60000;
      t = m[9] === '+' ? t - off : t + off;
    }
    return t;
  }

  /**
   * Núcleo do player. Dependências injetáveis para teste:
   * now(), setTimeout, clearTimeout, request(url, ok, fail), preload(url, ok, fail),
   * render(item, transition, ms), idle(), reducedMotion
   */
  function createPlayer(deps) {
    var items = [];
    var offset = 0;
    var failures = {};
    var current = null;
    var lastIndex = -1;
    var slideTimer = null;
    var pollTimer = null;
    var watchTimer = null;
    var loading = false;
    var idle = true;
    var lastPollFailed = false;

    function serverNow() {
      return deps.now() + offset;
    }

    function failed(url) {
      var f = failures[url];
      return f && f.count >= MAX_FAILURES;
    }

    function isValid(item) {
      if (!item || !item.url) return false;
      if (item.ends_at && parseIso(item.ends_at) <= serverNow()) return false;
      return !failed(item.url);
    }

    function indexOf(id) {
      for (var i = 0; i < items.length; i++) if (items[i].id === id) return i;
      return -1;
    }

    /** Lista de candidatos a partir do slide atual, na ordem vigente. */
    function candidates() {
      var start = current ? indexOf(current.id) : -1;
      if (start === -1) start = lastIndex;
      var out = [];
      for (var k = 1; k <= items.length; k++) {
        var item = items[(start + k + items.length) % items.length];
        if (isValid(item)) out.push(item);
      }
      return out;
    }

    function clearSlide() {
      if (slideTimer !== null) deps.clearTimeout(slideTimer);
      slideTimer = null;
    }

    function goIdle() {
      clearSlide();
      current = null;
      if (!idle) {
        idle = true;
        deps.idle();
      }
    }

    function show(item, list) {
      var transition = item.transition;
      if (deps.reducedMotion && (transition === 'slide-left' || transition === 'slide-right')) transition = 'fade';
      var same = current && current.id === item.id && !idle;
      if (same) transition = 'cut';
      current = item;
      lastIndex = indexOf(item.id);
      idle = false;
      deps.render(item, transition, transition === 'cut' ? 0 : item.transition_ms);
      clearSlide();
      slideTimer = deps.setTimeout(advance, Math.max(3, item.seconds) * 1000);
      // Pré-carrega a próxima arte enquanto esta está na tela.
      for (var i = 0; i < list.length; i++) {
        if (list[i].id !== item.id) {
          deps.preload(list[i].url, noop, noop);
          break;
        }
      }
    }

    function tryList(list, i) {
      if (i >= list.length) {
        goIdle();
        loading = false;
        return;
      }
      var item = list[i];
      deps.preload(
        item.url,
        function () {
          loading = false;
          delete failures[item.url];
          if (!isValid(item)) return advance();
          show(item, list.slice(i + 1).concat(list.slice(0, i + 1)));
        },
        function () {
          var f = failures[item.url] || { count: 0, at: 0 };
          f.count += 1;
          f.at = deps.now();
          failures[item.url] = f;
          tryList(list, i + 1);
        }
      );
    }

    function advance() {
      clearSlide();
      if (loading) return;
      var list = candidates();
      if (!list.length) return goIdle();
      loading = true;
      tryList(list, 0);
    }

    function forgetOldFailures(all) {
      var t = deps.now();
      for (var url in failures) {
        if (failures.hasOwnProperty(url) && (all || t - failures[url].at > FAILURE_RESET_MS)) delete failures[url];
      }
    }

    function apply(data, sentAt) {
      if (!data || !data.items) return;
      var serverTime = parseIso(data.now);
      if (!isNaN(serverTime)) {
        var receivedAt = deps.now();
        offset = serverTime - (sentAt ? (sentAt + receivedAt) / 2 : receivedAt);
      }
      items = data.items;
      forgetOldFailures(lastPollFailed);
      lastPollFailed = false;
      // Oferta pausada/removida sai da tela na hora; a nova ordem vale a partir do próximo slide.
      if (current && indexOf(current.id) === -1) return advance();
      if (idle || !current) advance();
    }

    function poll() {
      var sentAt = deps.now();
      deps.request(
        '/api/playlist?t=' + sentAt,
        function (data) {
          apply(data, sentAt);
          schedulePoll(POLL_MS);
        },
        function () {
          lastPollFailed = true;
          // Sem rede: segue com a lista atual; vencimentos continuam valendo pelo relógio.
          schedulePoll(POLL_MS);
        }
      );
    }

    function schedulePoll(ms) {
      if (pollTimer !== null) deps.clearTimeout(pollTimer);
      pollTimer = deps.setTimeout(poll, ms);
    }

    function watchdog() {
      if (current && !isValid(current)) advance();
      else if (idle && !loading && candidates().length) advance();
      watchTimer = deps.setTimeout(watchdog, WATCHDOG_MS);
    }

    return {
      start: function (initial) {
        if (initial) apply(initial, 0);
        else advance();
        watchTimer = deps.setTimeout(watchdog, WATCHDOG_MS);
        if (initial) schedulePoll(POLL_MS);
        else poll();
      },
      /** Rede voltou: consulta já e libera novas tentativas. */
      online: function () {
        forgetOldFailures(true);
        schedulePoll(0);
      },
      state: function () {
        return { items: items, current: current, idle: idle, offset: offset, failures: failures };
      },
      parseIso: parseIso
    };
  }

  function noop() {}

  // ------------------------------------------------------------ navegador

  function xhrJson(url, ok, fail) {
    var xhr = new XMLHttpRequest();
    var done = false;
    function finish(cb, arg) {
      if (done) return;
      done = true;
      cb(arg);
    }
    xhr.open('GET', url, true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.timeout = REQUEST_TIMEOUT_MS;
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status === 200) {
        var data;
        try {
          data = JSON.parse(xhr.responseText);
        } catch (e) {
          return finish(fail);
        }
        finish(ok, data);
      } else {
        finish(fail);
      }
    };
    xhr.ontimeout = function () {
      finish(fail);
    };
    xhr.onerror = function () {
      finish(fail);
    };
    xhr.send(null);
  }

  function preloadImage(url, ok, fail) {
    var img = new Image();
    var settled = false;
    var timer = setTimeout(function () {
      if (!settled) {
        settled = true;
        fail();
      }
    }, 20000);
    img.onload = function () {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (img.width > 0) ok();
      else fail();
    };
    img.onerror = function () {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fail();
    };
    img.src = url;
  }

  function setStyle(el, prop, value) {
    var cap = prop.charAt(0).toUpperCase() + prop.slice(1);
    el.style['webkit' + cap] = value;
    el.style[prop] = value;
  }

  function browserRenderer(doc) {
    var layers = [doc.getElementById('layer-a'), doc.getElementById('layer-b')];
    var front = 0;
    var idleScreen = doc.getElementById('idle');

    return {
      render: function (item, transition, ms) {
        var incoming = layers[1 - front];
        var outgoing = layers[front];
        setStyle(incoming, 'transition', 'none');
        incoming.style.backgroundImage = 'url("' + item.url.replace(/"/g, '%22') + '")';
        incoming.style.zIndex = '2';
        outgoing.style.zIndex = '1';
        var start = 'translateX(0)';
        if (transition === 'slide-left') start = 'translateX(-100%)';
        if (transition === 'slide-right') start = 'translateX(100%)';
        setStyle(incoming, 'transform', start);
        incoming.style.opacity = transition === 'fade' ? '0' : '1';
        incoming.style.visibility = 'visible';
        // Força o reflow para a transição partir do estado inicial.
        void incoming.offsetWidth;
        if (ms > 0) {
          var prop = transition === 'fade' ? 'opacity ' : (doc.documentElement.style.transform === undefined ? '-webkit-transform ' : 'transform ');
          setStyle(incoming, 'transition', prop + ms + 'ms ease-out');
        }
        setStyle(incoming, 'transform', 'translateX(0)');
        incoming.style.opacity = '1';
        idleScreen.className = 'idle hidden';
        setTimeout(function () {
          outgoing.style.visibility = 'hidden';
        }, ms + 50);
        front = 1 - front;
      },
      idle: function () {
        idleScreen.className = 'idle';
        layers[0].style.visibility = 'hidden';
        layers[1].style.visibility = 'hidden';
      }
    };
  }

  function requestFullscreen(doc) {
    var el = doc.documentElement;
    var fn = el.requestFullscreen || el.webkitRequestFullscreen || el.webkitRequestFullScreen || el.mozRequestFullScreen || el.msRequestFullscreen;
    if (!fn) return;
    try {
      var result = fn.call(el);
      if (result && typeof result.then === 'function') result.then(noop, noop);
    } catch (e) {
      // A TV recusou: a reprodução continua normalmente.
    }
  }

  function boot(win, doc) {
    var stage = doc.getElementById('stage');
    function fit() {
      // Ocupa a área visível mesmo quando a barra do navegador reduz a altura.
      var h = win.innerHeight || doc.documentElement.clientHeight;
      stage.style.height = h + 'px';
      doc.body.style.height = h + 'px';
    }
    fit();
    win.addEventListener('resize', fit, false);
    win.addEventListener('orientationchange', fit, false);

    var button = doc.getElementById('fullscreen');
    var hideTimer = null;
    function showButton() {
      button.className = 'fullscreen';
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(function () {
        button.className = 'fullscreen hidden';
        if (doc.activeElement === button) button.blur();
      }, BUTTON_VISIBLE_MS);
    }
    button.addEventListener('click', function () {
      requestFullscreen(doc);
      button.className = 'fullscreen hidden';
    }, false);
    doc.addEventListener('keydown', function (e) {
      if (button.className.indexOf('hidden') !== -1) {
        showButton();
        button.focus();
        if (e.keyCode === 13) e.preventDefault();
      } else {
        showButton();
      }
    }, false);
    doc.addEventListener('mousemove', showButton, false);
    doc.addEventListener('touchstart', showButton, false);
    showButton();
    try {
      button.focus();
    } catch (e) {}

    var reduced = false;
    try {
      reduced = !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) {}

    var r = browserRenderer(doc);
    var player = createPlayer({
      now: function () {
        return new Date().getTime();
      },
      setTimeout: function (fn, ms) {
        return win.setTimeout(fn, ms);
      },
      clearTimeout: function (id) {
        win.clearTimeout(id);
      },
      request: xhrJson,
      preload: preloadImage,
      render: r.render,
      idle: r.idle,
      reducedMotion: reduced
    });
    win.addEventListener('online', player.online, false);
    player.start(win.BRAVOX_INITIAL || null);
    win.bravoxPlayer = player;
  }

  root.BravoxPlayer = { createPlayer: createPlayer, parseIso: parseIso };
  if (root.document && root.document.getElementById && root.document.getElementById('stage')) {
    boot(root, root.document);
  }
})(this);
