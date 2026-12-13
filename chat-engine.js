/* chat-kit free / chat-engine.js
   ──────────────────────────────────────
   できること:
     - from: [...]          相手のセリフ（順次表示・タイピング演出）
     - choices: [...]       はい/いいえ等の選択肢
     - input: { rules, fallback }
                            自由入力 → キーワード一致で次へ
     - image: 'path.png'    画像 1 枚
     - next: 'nodeId'       無条件で次のノードへ
     - end: true            終了 (endText / trigger / modal を併用可)
     - storageKey 指定で進行を localStorage に自動保存（リロード復帰）
     - 終了モーダル + X シェアボタン

   できないこと（pro 版で対応）:
     - フラグ管理 / 条件分岐
     - 数値カウンタ / 複数エンディング (branch)
     - 複数返信の wait/delay 指定
     - 画像複数 / リンクカード / フェード遷移
     - timeout / nearMiss
*/
(function (global) {
  "use strict";

  function ChatEngine(options) {
    this.opts = Object.assign({
      mount: '#chatThread',
      footer: '#chatFooter',
      scenario: null,
      startNode: 'start',
      storageKey: null,            // 指定したら localStorage に保存
      typingMin: 800,
      typingPerChar: 30,
      readMin: 600,
      readPerChar: 35,
      readMax: 2000,
      onEnd: null
    }, options || {});

    this.thread = typeof this.opts.mount === 'string'
      ? document.querySelector(this.opts.mount)
      : this.opts.mount;
    if (!this.thread) throw new Error('chat-engine: mount element not found');

    this.footer = typeof this.opts.footer === 'string'
      ? document.querySelector(this.opts.footer)
      : this.opts.footer;
    if (!this.footer) this.footer = this.thread; // 後方互換

    this.scenario = this.opts.scenario;
    if (!this.scenario) throw new Error('chat-engine: scenario is required');

    this.state = this._loadState() || {
      currentNode: this.opts.startNode,
      visited:     [],
      replies:     {}
    };
  }

  ChatEngine.prototype.start = function () {
    var resume = this.state.visited.length > 0;
    if (resume) {
      this._renderHistory();
      var self = this;
      setTimeout(function () { self._play(self.state.currentNode); }, 300);
    } else {
      this._play(this.opts.startNode);
    }
  };

  // ─── 開発時にコンソールから叩く想定の公開API ─────────────
  ChatEngine.prototype.jumpTo = function (nodeId) {
    if (!this.scenario[nodeId]) { console.warn('node not found:', nodeId); return false; }
    var i = this.state.visited.indexOf(nodeId);
    if (i !== -1) this.state.visited.splice(i, 1);
    delete this.state.replies[nodeId];
    this.thread.innerHTML = '';
    this.footer.innerHTML = '';
    this._play(nodeId);
    return true;
  };
  ChatEngine.prototype.reset = function (reload) {
    if (this.opts.storageKey) {
      try { localStorage.removeItem(this.opts.storageKey); } catch (e) {}
    }
    this.state = { currentNode: this.opts.startNode, visited: [], replies: {} };
    if (reload !== false) location.reload();
  };
  ChatEngine.prototype.list = function () { return Object.keys(this.scenario); };
  ChatEngine.prototype.help = function () {
    console.log([
      '── chat-kit free / 開発用コマンド ─────────',
      'engine.jumpTo("nodeId")    任意のノードへジャンプ',
      'engine.reset()             進行をリセットしてリロード',
      'engine.list()              全ノードID',
      'engine.state               現在の進行 (currentNode/visited/replies)'
    ].join('\n'));
  };

  // ────────────────────────────
  // 永続化
  // ────────────────────────────
  ChatEngine.prototype._loadState = function () {
    if (!this.opts.storageKey) return null;
    try {
      var raw = localStorage.getItem(this.opts.storageKey);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s.visited) s.visited = [];
      if (!s.replies) s.replies = {};
      if (!s.currentNode) s.currentNode = this.opts.startNode;
      return s;
    } catch (e) { return null; }
  };
  ChatEngine.prototype._saveState = function () {
    if (!this.opts.storageKey) return;
    try { localStorage.setItem(this.opts.storageKey, JSON.stringify(this.state)); } catch (e) {}
  };

  // ---- DOM ヘルパー ----
  ChatEngine.prototype._scroll = function () {
    var t = this.thread;
    var slack = t.scrollHeight - t.scrollTop - t.clientHeight;
    if (slack < 120) t.scrollTop = t.scrollHeight;
  };

  ChatEngine.prototype._append = function (el) {
    this.thread.appendChild(el);
    var self = this;
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        el.classList.add('show');
        self._scroll();
      });
    });
    return el;
  };

  ChatEngine.prototype._msg = function (text, dir) {
    var el = document.createElement('div');
    el.className = 'chat-msg ' + dir;
    el.textContent = text;
    return this._append(el);
  };

  ChatEngine.prototype._image = function (src) {
    var el = document.createElement('div');
    el.className = 'chat-image';
    el.innerHTML = '<img src="' + src + '" alt="">';
    return this._append(el);
  };

  ChatEngine.prototype._typing = function () {
    var el = document.createElement('div');
    el.className = 'chat-typing';
    el.innerHTML = '<span></span><span></span><span></span>';
    this.thread.appendChild(el);
    this._scroll();
    return el;
  };

  // リロード復帰時に過去ノードを静的に再描画
  ChatEngine.prototype._renderHistory = function () {
    var self = this;
    var currentNodeId = this.state.currentNode;
    this.state.visited.forEach(function (nodeId) {
      // 現在ノードは続いて _play() で再生されるので、ここでスキップ
      // しないと from が二重表示になる（再訪時も from を流す仕様のため）。
      if (nodeId === currentNodeId) return;
      var node = self.scenario[nodeId];
      if (!node) return;
      (node.from || []).forEach(function (line) {
        var el = document.createElement('div');
        el.className = 'chat-msg from show';
        el.textContent = line;
        self.thread.appendChild(el);
      });
      if (node.image) {
        var img = document.createElement('div');
        img.className = 'chat-image show';
        img.innerHTML = '<img src="' + node.image + '" alt="">';
        self.thread.appendChild(img);
      }
      var reply = self.state.replies[nodeId];
      if (reply) {
        var to = document.createElement('div');
        to.className = 'chat-msg to show';
        to.textContent = reply;
        self.thread.appendChild(to);
      }
    });
    this._scroll();
  };

  // ---- 1ノード再生 ----
  ChatEngine.prototype._play = function (nodeId) {
    var node = this.scenario[nodeId];
    if (!node) return;

    var firstVisit = this.state.visited.indexOf(nodeId) === -1;
    if (firstVisit) this.state.visited.push(nodeId);
    this.state.currentNode = nodeId;
    this._saveState();

    var self = this;
    var lines = node.from || [];
    var i = 0;

    function nextLine() {
      if (i >= lines.length) { self._afterFrom(node, nodeId, firstVisit); return; }
      var t = self._typing();
      var msg = lines[i++];
      var typingDelay = self.opts.typingMin + msg.length * self.opts.typingPerChar;
      var readDelay = Math.min(self.opts.readMax, self.opts.readMin + msg.length * self.opts.readPerChar);
      setTimeout(function () {
        t.remove();
        self._msg(msg, 'from');
        setTimeout(nextLine, readDelay);
      }, typingDelay);
    }

    // 再訪時も from を再生する。スキップすると無言で進んでしまい
    // 「止まった」ように見えるため。副作用 (setFlag 等) はそもそも
    // 無いキットなので二重発動の心配もない。
    nextLine();
  };

  ChatEngine.prototype._afterFrom = function (node, nodeId, firstVisit) {
    var self = this;
    if (node.image) this._image(node.image);

    // 選択肢を一度選んでいて再訪なら、当時の選択をそのまま辿る（復帰用）
    var prevReply = this.state.replies[nodeId];
    if (prevReply && !firstVisit && node.choices) {
      var ch = node.choices.filter(function (c) { return c.text === prevReply; })[0];
      if (ch) setTimeout(function () { self._play(ch.next); }, 100);
      return;
    }

    if (node.choices) {
      setTimeout(function () { self._showChoices(node.choices, nodeId); }, 400);
    } else if (node.input) {
      setTimeout(function () { self._showInput(node.input, nodeId); }, 400);
    } else if (node.next) {
      setTimeout(function () { self._play(node.next); }, 700);
    } else if (node.end) {
      setTimeout(function () { self._showEnd(node); }, 500);
    }
  };

  // ---- 選択肢 ----
  ChatEngine.prototype._showChoices = function (choices, nodeId) {
    var self = this;
    this.footer.innerHTML = '';
    var wrap = document.createElement('div');
    wrap.className = 'chat-choices';
    choices.forEach(function (c) {
      var btn = document.createElement('button');
      btn.className = 'chat-choice';
      btn.textContent = c.text;
      btn.addEventListener('click', function () {
        self.footer.innerHTML = '';
        self._msg(c.text, 'to');
        self.state.replies[nodeId] = c.text;
        self._saveState();
        setTimeout(function () { self._play(c.next); }, 700);
      });
      wrap.appendChild(btn);
    });
    this.footer.appendChild(wrap);
    this._scroll();
  };

  // ---- 自由入力（キーワード一致） ----
  ChatEngine.prototype._showInput = function (spec, nodeId) {
    var self = this;
    this.footer.innerHTML = '';
    var form = document.createElement('form');
    form.className = 'chat-input-form';
    var input = document.createElement('input');
    input.type = 'text';
    input.placeholder = spec.placeholder || '送信';
    input.autocomplete = 'off';
    var btn = document.createElement('button');
    btn.type = 'submit';
    btn.textContent = '送信';
    form.appendChild(input);
    form.appendChild(btn);
    this.footer.appendChild(form);
    this._scroll();
    // モバイルでフォーム出現と同時にキーボードが上がるのを避けるため
    // 初回 focus は行わない（ユーザーがタップしたら焦点が入る）。

    function normalize(s) {
      return s.replace(/\s+/g, '').replace(/[、。・！？!?]/g, '').toLowerCase();
    }
    function match(value, rules) {
      var nv = normalize(value);
      for (var i = 0; i < rules.length; i++) {
        var keys = rules[i].match || [];
        for (var j = 0; j < keys.length; j++) {
          var k = normalize(keys[j]);
          if (!k) continue;
          if (nv === k) return rules[i];
        }
      }
      return null;
    }

    function submit(e) {
      if (e) e.preventDefault();
      var v = input.value.trim();
      if (!v) return;
      var rule = match(v, spec.rules || []);
      if (rule) {
        self.footer.innerHTML = '';
        self._msg(v, 'to');
        self.state.replies[nodeId] = v;
        self._saveState();
        setTimeout(function () { self._play(rule.next); }, 700);
        return;
      }
      // 失敗 → 入力欄を一旦無効化、相手の fallback を返してから入力に戻す
      input.value = '';
      input.disabled = true;
      btn.disabled = true;
      self._msg(v, 'to');
      setTimeout(function () {
        var t = self._typing();
        setTimeout(function () {
          t.remove();
          self._msg(spec.fallback || 'うーん、ちょっと違うみたい。', 'from');
          input.disabled = false;
          btn.disabled = false;
          input.focus();
          self._scroll();
        }, 1000);
      }, 500);
    }

    form.addEventListener('submit', submit);

    // IME 中の Enter を誤発火させない
    var composing = false;
    var lastCompositionEnd = 0;
    input.addEventListener('compositionstart', function () { composing = true; });
    input.addEventListener('compositionend',   function () {
      composing = false; lastCompositionEnd = Date.now();
    });
    input.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      if (composing || e.isComposing || e.keyCode === 229) return;
      if (Date.now() - lastCompositionEnd < 100) return;
      e.preventDefault();
      submit();
    });
  };

  // ---- 終了 ----
  ChatEngine.prototype._showEnd = function (node) {
    var self = this;

    if (node.endText) {
      var el = document.createElement('div');
      el.className = 'chat-end';
      el.textContent = node.endText;
      this.thread.appendChild(el);
    }

    this.footer.innerHTML = '';
    if (node.modal && node.trigger) {
      var btn = document.createElement('button');
      btn.className = 'chat-end-trigger';
      btn.textContent = node.trigger;
      btn.addEventListener('click', function () { self._openModal(node.modal); });
      this.footer.appendChild(btn);
    } else if (node.modal) {
      setTimeout(function () { self._openModal(node.modal); }, 800);
    }

    this._scroll();
    if (typeof this.opts.onEnd === 'function') this.opts.onEnd(node, this.state);
  };

  ChatEngine.prototype._openModal = function (modalSpec) {
    var self = this;

    var overlay = document.createElement('div');
    overlay.className = 'chat-end-overlay';

    var modal = document.createElement('div');
    modal.className = 'chat-end-modal';

    var close = document.createElement('button');
    close.className = 'chat-end-close';
    close.setAttribute('aria-label', '閉じる');
    close.textContent = '×';

    var msg = document.createElement('div');
    msg.className = 'chat-end-message';
    msg.textContent = modalSpec.message || '';

    modal.appendChild(close);
    modal.appendChild(msg);

    if (modalSpec.share) {
      var share = document.createElement('a');
      share.className = 'chat-end-share';
      share.target = '_blank';
      share.rel = 'noopener noreferrer';
      var url = 'https://docs.google.com/forms/d/e/1FAIpQLSdN25H3IxOKN0DkvrLVo-eWOrFo49jLCOziiLzsnKTckWZczA/viewform?usp=publish-editor' +
        encodeURIComponent(modalSpec.share.text || '') +
        '&url=' + encodeURIComponent(modalSpec.share.url || location.href);
      share.href = url;
      share.textContent = modalSpec.share.label || '結果をシェア';
      modal.appendChild(share);
    }

    // 「最初から」ボタン — 進行をクリアしてリロード
    if (modalSpec.replay !== false) {
      var replay = document.createElement('button');
      replay.className = 'chat-end-replay';
      replay.type = 'button';
      replay.textContent = modalSpec.replayLabel || '最初から';
      replay.addEventListener('click', function () { self.reset(); });
      modal.appendChild(replay);
    }

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        overlay.classList.add('open');
        overlay.classList.add('visible');
      });
    });

    function dismiss() {
      overlay.classList.remove('visible');
      setTimeout(function () { overlay.remove(); }, 500);
    }
    close.addEventListener('click', dismiss);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) dismiss(); });
  };



  global.ChatEngine = ChatEngine;
})(window);
