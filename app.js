/* =============================================================
   Дедлайн-трекер — логика приложения
   Данные хранятся в localStorage (никакой SQL не нужен).
   ============================================================= */
(function () {
  'use strict';

  var STORAGE_KEY = 'deadline-tracker.v1';
  var BACKUP_KEY = 'deadline-tracker.v1.backup';
  var HINT_KEY = 'deadline-tracker.hint-dismissed';
  var DEFAULT_TIME = '23:59';

  var state = { tasks: [], filter: 'all' };
  var editingId = null;
  var deleteArmed = false;
  var deleteTimer = null;

  /* ---------------- элементы ---------------- */
  var $ = function (sel) { return document.querySelector(sel); };
  var listEl = $('#list');
  var overlay = $('#overlay');
  var menuOverlay = $('#menuOverlay');
  var installOverlay = $('#installOverlay');
  var form = $('#taskForm');
  var fTitle = $('#fTitle');
  var fSubject = $('#fSubject');
  var fDate = $('#fDate');
  var fTime = $('#fTime');
  var fNotes = $('#fNotes');
  var prioritySeg = $('#prioritySeg');
  var sheetTitle = $('#sheetTitle');
  var submitBtn = $('#submitBtn');
  var deleteBtn = $('#deleteBtn');
  var formError = $('#formError');
  var toastEl = $('#toast');
  var importFile = $('#importFile');

  /* ---------------- утилиты ---------------- */
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function toDateInput(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function startOfDay(d) {
    var x = new Date(d.getTime());
    x.setHours(0, 0, 0, 0);
    return x;
  }

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate();
  }

  function plural(n, forms) {
    var n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return forms[0];
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
    return forms[2];
  }

  function taskDate(task) { return new Date(task.due); }

  function spanParts(ms) {
    var mins = Math.max(1, Math.round(ms / 60000));
    if (mins < 60) return { n: mins, forms: ['минута', 'минуты', 'минут'], fem: true };
    var hours = Math.round(ms / 3600000);
    if (hours < 24) return { n: hours, forms: ['час', 'часа', 'часов'], fem: false };
    var days = Math.round(ms / 86400000);
    return { n: days, forms: ['день', 'дня', 'дней'], fem: false };
  }

  function spanText(ms) {
    var p = spanParts(ms);
    return p.n + ' ' + plural(p.n, p.forms);
  }

  function leftText(ms) {
    var p = spanParts(ms);
    if (p.n === 1) return (p.fem ? 'осталась' : 'остался') + ' 1 ' + p.forms[0];
    return 'осталось ' + p.n + ' ' + plural(p.n, p.forms);
  }

  function countdownOf(task, now) {
    if (task.done) return { text: 'закрыто', tone: '' };
    var diff = taskDate(task).getTime() - now.getTime();
    if (diff < 0) return { text: 'просрочено на ' + spanText(-diff), tone: 'overdue' };
    if (diff < 3600000) return { text: 'меньше часа', tone: 'soon' };
    return {
      text: leftText(diff),
      tone: diff < 86400000 ? 'soon' : ''
    };
  }

  var dayFmt = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' });
  var longFmt = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });

  function dueLabel(task, now) {
    var d = taskDate(task);
    var time = pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (sameDay(d, now)) return 'сегодня · ' + time;
    var tomorrow = new Date(now.getTime() + 86400000);
    if (sameDay(d, tomorrow)) return 'завтра · ' + time;
    return dayFmt.format(d).replace(/\./g, '') + ' · ' + time;
  }

  /* ---------------- хранилище ---------------- */
  function normalizeTask(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var title = String(raw.title || '').trim();
    var due = String(raw.due || '');
    if (!title || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(due)) return null;
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
      title: title.slice(0, 140),
      subject: String(raw.subject || '').trim().slice(0, 40),
      notes: String(raw.notes || '').slice(0, 600),
      due: due.slice(0, 16),
      priority: ['low', 'normal', 'high'].indexOf(raw.priority) >= 0 ? raw.priority : 'normal',
      done: !!raw.done,
      createdAt: raw.createdAt || new Date().toISOString(),
      completedAt: raw.completedAt || null
    };
  }

  function readStore(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      var arr = Array.isArray(parsed) ? parsed : parsed.tasks;
      if (!Array.isArray(arr)) return null;
      return arr.map(normalizeTask).filter(Boolean);
    } catch (e) {
      return null;
    }
  }

  function load() {
    var tasks = readStore(STORAGE_KEY);
    if (tasks === null) tasks = readStore(BACKUP_KEY);
    state.tasks = tasks || [];
  }

  function persist() {
    try {
      var payload = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), tasks: state.tasks });
      localStorage.setItem(STORAGE_KEY, payload);
      localStorage.setItem(BACKUP_KEY, payload);
    } catch (e) {
      toast('Не удалось сохранить: память переполнена');
    }
  }

  /* ---------------- тост ---------------- */
  var toastTimer = null;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.hidden = false;
    void toastEl.offsetWidth;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('is-visible');
      setTimeout(function () { toastEl.hidden = true; }, 240);
    }, 2100);
  }

  /* ---------------- вычисления ---------------- */
  function isOverdue(task, now) {
    return !task.done && taskDate(task).getTime() < now.getTime();
  }

  function matches(task, filter, now) {
    if (filter === 'done') return task.done;
    if (task.done) return false;
    var due = taskDate(task).getTime();
    if (filter === 'overdue') return due < now.getTime();
    if (filter === 'today') return sameDay(taskDate(task), now);
    if (filter === 'week') return due >= now.getTime() && due < now.getTime() + 7 * 86400000;
    return true;
  }

  function groupOf(task, now) {
    if (task.done) return 'done';
    var due = taskDate(task).getTime();
    if (due < now.getTime()) return 'overdue';
    var today = startOfDay(now);
    var tomorrow = today.getTime() + 86400000;
    if (due < tomorrow) return 'today';
    if (due < tomorrow + 86400000) return 'tomorrow';
    if (due < today.getTime() + 7 * 86400000) return 'week';
    return 'later';
  }

  var GROUP_TITLES = {
    overdue: 'Просрочено',
    today: 'Сегодня',
    tomorrow: 'Завтра',
    week: 'На этой неделе',
    later: 'Позже',
    done: 'Готово'
  };
  var GROUP_ORDER = ['overdue', 'today', 'tomorrow', 'week', 'later', 'done'];

  /* ---------------- отрисовка ---------------- */
  function renderHeader() {
    var now = new Date();
    $('#todayLabel').textContent = 'Учеба · ' + longFmt.format(now);
  }

  function renderStats() {
    var now = new Date();
    var active = 0, overdue = 0, done = 0;
    state.tasks.forEach(function (t) {
      if (t.done) { done++; return; }
      active++;
      if (isOverdue(t, now)) overdue++;
    });
    var total = state.tasks.length;
    var pct = total ? Math.round((done / total) * 100) : 0;

    $('#statActive').textContent = active;
    $('#statOverdue').textContent = overdue;
    $('#statDone').textContent = done;
    $('#progressBar').style.width = pct + '%';
    $('#progressText').textContent = total
      ? done + ' из ' + total + ' ' + plural(total, ['задачи', 'задач', 'задач']) + ' закрыто · ' + pct + '%'
      : 'Пока ни одной задачи';
  }

  function renderChips() {
    var now = new Date();
    ['all', 'today', 'week', 'overdue', 'done'].forEach(function (f) {
      var n = state.tasks.filter(function (t) { return matches(t, f, now); }).length;
      var el = document.querySelector('[data-count="' + f + '"]');
      if (el) el.textContent = n;
    });
    Array.prototype.forEach.call(document.querySelectorAll('.chip'), function (chip) {
      chip.classList.toggle('is-active', chip.getAttribute('data-filter') === state.filter);
    });
  }

  function cardHtml(task, now) {
    var due = taskDate(task);
    var cd = countdownOf(task, now);
    var cls = ['task'];
    if (task.priority === 'high') cls.push('task--high');
    if (task.done) cls.push('task--done');

    var badge = '';
    if (task.priority === 'high') badge = '<span class="badge badge--high">срочно</span>';
    else if (task.priority === 'low') badge = '<span class="badge badge--low">низкий</span>';

    var meta = '';
    if (task.subject) {
      meta += '<span class="task__subject">' + escapeHtml(task.subject) + '</span><span class="task__sep">/</span>';
    }
    meta += '<span>' + escapeHtml(dueLabel(task, now)) + '</span>';

    var note = task.notes
      ? '<p class="task__note">' + escapeHtml(task.notes) + '</p>'
      : '';

    return '' +
      '<article class="' + cls.join(' ') + '" data-id="' + escapeHtml(task.id) + '" tabindex="0" role="button" aria-label="' + escapeHtml(task.title) + '">' +
        '<button class="task__check" type="button" data-action="toggle" aria-pressed="' + (task.done ? 'true' : 'false') + '" aria-label="' + (task.done ? 'Вернуть в работу' : 'Отметить выполненной') + '"></button>' +
        '<div class="task__body">' +
          '<div class="task__meta">' + meta + '</div>' +
          '<h3 class="task__title">' + escapeHtml(task.title) + '</h3>' +
          note +
          '<div class="task__foot">' + badge +
            '<span class="countdown' + (cd.tone ? ' countdown--' + cd.tone : '') + '" data-countdown="' + escapeHtml(task.due) + '">' + cd.text + '</span>' +
          '</div>' +
        '</div>' +
      '</article>';
  }

  function emptyHtml() {
    var map = {
      all: ['—', 'Пока ни одной задачи.', 'Добавьте первую — кнопка внизу.'],
      today: ['—', 'На сегодня пусто.', 'Хороший день, чтобы выдохнуть.'],
      week: ['—', 'На неделю пусто.', 'Ближайшие 7 дней свободны.'],
      overdue: ['—', 'Просрочек нет.', 'Так и держите.'],
      done: ['—', 'Ничего не закрыто.', 'Отметьте задачу галочкой.']
    };
    var m = map[state.filter] || map.all.slice();
    if (state.filter === 'all' && state.tasks.length) {
      m = ['—', 'Всё закрыто.', 'Отдыхайте — или добавьте новую задачу.'];
    }
    return '<div class="empty"><p class="empty__mark">' + m[0] + '</p>' +
      '<p class="empty__text">' + m[1] + '</p>' +
      '<p class="empty__hint">' + m[2] + '</p></div>';
  }

  function renderList() {
    var now = new Date();
    var shown = state.tasks.filter(function (t) { return matches(t, state.filter, now); });

    if (!shown.length) {
      listEl.innerHTML = emptyHtml();
      return;
    }

    var buckets = {};
    shown.forEach(function (t) {
      var g = groupOf(t, now);
      (buckets[g] || (buckets[g] = [])).push(t);
    });

    var html = '';
    GROUP_ORDER.forEach(function (g) {
      var items = buckets[g];
      if (!items || !items.length) return;
      items.sort(function (a, b) {
        if (g === 'done') {
          return new Date(b.completedAt || 0) - new Date(a.completedAt || 0);
        }
        return taskDate(a) - taskDate(b);
      });

      html += '<section class="group group--' + g + '">' +
        '<div class="group__head">' +
          '<h2 class="group__title">' + GROUP_TITLES[g] + '</h2>' +
          '<span class="group__count">' + items.length + '</span>' +
          '<span class="group__rule"></span>' +
        '</div>' +
        items.map(function (t) { return cardHtml(t, now); }).join('') +
      '</section>';
    });

    listEl.innerHTML = html;
  }

  function render() {
    renderHeader();
    renderStats();
    renderChips();
    renderList();
    renderSubjects();
  }

  function refreshCountdowns() {
    var now = new Date();
    Array.prototype.forEach.call(document.querySelectorAll('[data-countdown]'), function (el) {
      var task = state.tasks.filter(function (t) { return t.id === el.closest('.task').getAttribute('data-id'); })[0];
      if (!task) return;
      var cd = countdownOf(task, now);
      el.textContent = cd.text;
      el.className = 'countdown' + (cd.tone ? ' countdown--' + cd.tone : '');
    });
  }

  /* ---------------- шторки ---------------- */
  var lockCount = 0;

  function openSheet(el) {
    el.hidden = false;
    lockCount++;
    document.documentElement.classList.add('is-locked');
  }

  function closeSheet(el) {
    if (el.hidden) return;
    el.hidden = true;
    lockCount = Math.max(0, lockCount - 1);
    if (!lockCount) document.documentElement.classList.remove('is-locked');
  }

  var openOverlays = function () { return [overlay, menuOverlay, installOverlay]; };

  function closeAllSheets() {
    openOverlays().forEach(closeSheet);
  }

  /* ---------------- форма ---------------- */
  function setPriority(value) {
    Array.prototype.forEach.call(prioritySeg.querySelectorAll('.seg__btn'), function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-priority') === value);
    });
  }

  function getPriority() {
    var active = prioritySeg.querySelector('.seg__btn.is-active');
    return active ? active.getAttribute('data-priority') : 'normal';
  }

  function resetDeleteButton() {
    deleteArmed = false;
    clearTimeout(deleteTimer);
    deleteBtn.classList.remove('is-armed');
    deleteBtn.textContent = 'Удалить';
  }

  function openEditor(id) {
    editingId = id || null;
    var task = id ? state.tasks.filter(function (t) { return t.id === id; })[0] : null;
    var today = new Date();

    form.reset();
    formError.hidden = true;
    resetDeleteButton();

    if (task) {
      sheetTitle.textContent = 'Задача';
      submitBtn.textContent = 'Сохранить';
      fTitle.value = task.title;
      fSubject.value = task.subject || '';
      fDate.value = task.due.slice(0, 10);
      fTime.value = task.due.slice(11, 16) || DEFAULT_TIME;
      fNotes.value = task.notes || '';
      setPriority(task.priority);
      deleteBtn.hidden = false;
    } else {
      sheetTitle.textContent = 'Новая задача';
      submitBtn.textContent = 'Добавить';
      fDate.value = toDateInput(today);
      fTime.value = DEFAULT_TIME;
      fNotes.value = '';
      setPriority('normal');
      deleteBtn.hidden = true;
    }

    openSheet(overlay);
    setTimeout(function () {
      try { fTitle.focus({ preventScroll: true }); } catch (e) { fTitle.focus(); }
    }, 320);
  }

  function closeEditor() {
    closeSheet(overlay);
    editingId = null;
    resetDeleteButton();
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var title = fTitle.value.trim();
    var date = fDate.value;
    if (!title || !date) {
      formError.hidden = false;
      if (!title) fTitle.focus();
      return;
    }
    var time = fTime.value || DEFAULT_TIME;
    var due = date + 'T' + time;

    if (editingId) {
      var task = state.tasks.filter(function (t) { return t.id === editingId; })[0];
      if (task) {
        task.title = title;
        task.subject = fSubject.value.trim();
        task.notes = fNotes.value.trim();
        task.due = due;
        task.priority = getPriority();
      }
      toast('Сохранено');
    } else {
      state.tasks.push(normalizeTask({
        id: uid(),
        title: title,
        subject: fSubject.value.trim(),
        notes: fNotes.value.trim(),
        due: due,
        priority: getPriority(),
        done: false,
        createdAt: new Date().toISOString()
      }));
      toast('Задача добавлена');
    }

    persist();
    render();
    closeEditor();
  });

  deleteBtn.addEventListener('click', function () {
    if (!editingId) return;
    if (!deleteArmed) {
      deleteArmed = true;
      deleteBtn.classList.add('is-armed');
      deleteBtn.textContent = 'Точно удалить?';
      clearTimeout(deleteTimer);
      deleteTimer = setTimeout(resetDeleteButton, 4000);
      return;
    }
    state.tasks = state.tasks.filter(function (t) { return t.id !== editingId; });
    persist();
    render();
    closeEditor();
    toast('Задача удалена');
  });

  prioritySeg.addEventListener('click', function (e) {
    var btn = e.target.closest('.seg__btn');
    if (!btn) return;
    setPriority(btn.getAttribute('data-priority'));
  });

  $('#quickDates').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-quick]');
    if (!btn) return;
    var days = parseInt(btn.getAttribute('data-quick'), 10);
    var d = new Date();
    d.setDate(d.getDate() + days);
    fDate.value = toDateInput(d);
  });

  /* ---------------- список ---------------- */
  listEl.addEventListener('click', function (e) {
    var check = e.target.closest('[data-action="toggle"]');
    var card = e.target.closest('.task');
    if (!card) return;
    var id = card.getAttribute('data-id');
    if (check) {
      e.stopPropagation();
      toggleTask(id);
      return;
    }
    openEditor(id);
  });

  listEl.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var card = e.target.closest('.task');
    if (!card) return;
    e.preventDefault();
    openEditor(card.getAttribute('data-id'));
  });

  function toggleTask(id) {
    var task = state.tasks.filter(function (t) { return t.id === id; })[0];
    if (!task) return;
    task.done = !task.done;
    task.completedAt = task.done ? new Date().toISOString() : null;
    persist();
    render();
    if (task.done) toast('Закрыто');
  }

  /* ---------------- фильтры ---------------- */
  $('#filters').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    state.filter = chip.getAttribute('data-filter');
    renderChips();
    renderList();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  /* ---------------- меню ---------------- */
  $('#menuBtn').addEventListener('click', function () {
    openSheet(menuOverlay);
  });
  $('#closeMenu').addEventListener('click', function () { closeSheet(menuOverlay); });
  $('#closeSheet').addEventListener('click', closeEditor);
  $('#closeInstall').addEventListener('click', function () { closeSheet(installOverlay); });
  $('#installDone').addEventListener('click', function () { closeSheet(installOverlay); });

  $('#addBtn').addEventListener('click', function () { openEditor(null); });

  $('#installBtn').addEventListener('click', function () {
    closeSheet(menuOverlay);
    openSheet(installOverlay);
  });

  $('#dismissHint').addEventListener('click', function () {
    $('#installHint').hidden = true;
    try { localStorage.setItem(HINT_KEY, '1'); } catch (e) {}
  });

  openOverlays().forEach(function (ov) {
    ov.addEventListener('click', function (e) {
      if (e.target !== ov) return;
      if (ov === overlay) closeEditor(); else closeSheet(ov);
    });
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (!overlay.hidden) closeEditor();
      else if (!menuOverlay.hidden) closeSheet(menuOverlay);
      else if (!installOverlay.hidden) closeSheet(installOverlay);
    }
    if ((e.key === 'n' || e.key === 'N' || e.key === 'т') && overlay.hidden && menuOverlay.hidden && installOverlay.hidden) {
      if (document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
      e.preventDefault();
      openEditor(null);
    }
  });

  /* ---------------- экспорт / импорт ---------------- */
  $('#exportBtn').addEventListener('click', function () {
    var data = {
      app: 'deadline-tracker',
      version: 1,
      exportedAt: new Date().toISOString(),
      tasks: state.tasks
    };
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'deadlines-' + toDateInput(new Date()) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
    closeSheet(menuOverlay);
    toast('Копия сохранена в файл');
  });

  $('#importBtn').addEventListener('click', function () { importFile.click(); });

  importFile.addEventListener('change', function () {
    var file = importFile.files && importFile.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var added = 0;
      try {
        var parsed = JSON.parse(String(reader.result));
        var arr = Array.isArray(parsed) ? parsed : parsed.tasks;
        if (!Array.isArray(arr)) throw new Error('bad');
        var existing = {};
        state.tasks.forEach(function (t) { existing[t.id] = true; });
        var pairs = state.tasks.map(function (t) { return t.title + '|' + t.due; });
        arr.forEach(function (raw) {
          var t = normalizeTask(raw);
          if (!t) return;
          var key = t.title + '|' + t.due;
          if (existing[t.id] || pairs.indexOf(key) >= 0) return;
          state.tasks.push(t);
          existing[t.id] = true;
          pairs.push(key);
          added++;
        });
        persist();
        render();
        closeSheet(menuOverlay);
        toast(added ? 'Добавлено задач: ' + added : 'Новых задач не найдено');
      } catch (err) {
        toast('Не удалось прочитать файл');
      }
      importFile.value = '';
    };
    reader.readAsText(file);
  });

  function armableButton(btn, action) {
    var armed = false;
    var timer = null;
    btn.addEventListener('click', function () {
      if (!armed) {
        armed = true;
        btn.dataset.label = btn.querySelector('span').textContent;
        btn.querySelector('span').textContent = 'Нажмите ещё раз';
        timer = setTimeout(function () {
          armed = false;
          btn.querySelector('span').textContent = btn.dataset.label;
        }, 4000);
        return;
      }
      clearTimeout(timer);
      armed = false;
      btn.querySelector('span').textContent = btn.dataset.label;
      action();
    });
  }

  armableButton($('#clearDoneBtn'), function () {
    var before = state.tasks.length;
    state.tasks = state.tasks.filter(function (t) { return !t.done; });
    if (before === state.tasks.length) { toast('Выполненных нет'); return; }
    persist();
    render();
    closeSheet(menuOverlay);
    toast('Выполненные убраны');
  });

  armableButton($('#resetBtn'), function () {
    state.tasks = [];
    persist();
    render();
    closeSheet(menuOverlay);
    toast('Все задачи удалены');
  });

  /* ---------------- подсказка установки ---------------- */
  function isIOS() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function isStandalone() {
    return navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  }

  function maybeShowHint() {
    var dismissed = false;
    try { dismissed = localStorage.getItem(HINT_KEY) === '1'; } catch (e) {}
    if (dismissed || isStandalone() || !isIOS()) return;
    $('#installHint').hidden = false;
  }

  /* ---------------- данные предметов ---------------- */
  function renderSubjects() {
    var seen = {};
    var subjects = [];
    state.tasks.forEach(function (t) {
      var s = (t.subject || '').trim();
      if (!s) return;
      var k = s.toLowerCase();
      if (seen[k]) return;
      seen[k] = true;
      subjects.push(s);
    });
    subjects.sort();
    document.getElementById('subjectList').innerHTML = subjects.map(function (s) {
      return '<option value="' + escapeHtml(s) + '"></option>';
    }).join('');
  }

  /* ---------------- синхронизация между вкладками ---------------- */
  window.addEventListener('storage', function (e) {
    if (e.key !== STORAGE_KEY) return;
    load();
    render();
  });

  /* ---------------- таймеры ---------------- */
  var lastDay = new Date().toDateString();
  setInterval(function () {
    if (document.hidden) return;
    var today = new Date().toDateString();
    if (today !== lastDay) {
      lastDay = today;
      render();
      return;
    }
    refreshCountdowns();
  }, 30000);

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) {
      render();
      lastDay = new Date().toDateString();
    }
  });

  /* ---------------- запуск ---------------- */
  load();
  render();
  setTimeout(maybeShowHint, 600);

  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    });
  }
})();
