/* MicroCoaster Forum : comportements du navigateur.
   Tout fonctionne sans ce fichier (lire, poster, répondre) ; il ajoute le
   confort : aperçu, envoi d'images, réactions, brouillons, temps réel. */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const csrf = $('meta[name="csrf"]').content;
  const me = Number(document.body.dataset.user) || 0;

  async function api(url, { body, raw, type } = {}) {
    const headers = { 'X-CSRF-Token': csrf, 'X-Requested-With': 'XMLHttpRequest' };
    if (raw) headers['Content-Type'] = type;
    else if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: raw || (body ? JSON.stringify(body) : undefined),
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || String(res.status));
    return data;
  }

  /* ---------- Messages éphémères ---------- */

  const toasts = $('[data-toasts]');
  function toast(text, error) {
    const el = document.createElement('div');
    el.className = error ? 'toast-error' : '';
    el.textContent = text;
    toasts.replaceChildren(el);
    setTimeout(() => el.remove(), 5000);
  }
  const flash = $('[data-toast]');
  if (flash) {
    setTimeout(() => flash.classList.add('is-out'), 4500);
    setTimeout(() => flash.remove(), 5000);
  }

  /* ---------- Thème ---------- */

  const themeButton = $('[data-theme-toggle]');
  if (themeButton) {
    themeButton.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem('theme', next);
      } catch {
        /* stockage indisponible : le choix vaut pour cette page */
      }
    });
  }

  /* ---------- Menus, raccourcis, confirmations ---------- */

  document.addEventListener('click', (event) => {
    for (const menu of $$('details.menu[open]')) {
      if (!menu.contains(event.target)) menu.open = false;
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      for (const menu of $$('details.menu[open]')) menu.open = false;
    }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (event.key === '/' && !typing && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      $('.searchbox input').focus();
    }
  });
  // Confirmation avant une action sans retour : une fenêtre du site, pas celle du navigateur.
  let confirmBox = null;
  const askConfirm = (message, onYes) => {
    if (!confirmBox) {
      confirmBox = document.createElement('dialog');
      confirmBox.className = 'confirm';
      const text = document.createElement('p');
      text.className = 'confirm-text';
      const row = document.createElement('div');
      row.className = 'confirm-actions';
      const no = document.createElement('button');
      no.type = 'button';
      no.className = 'btn btn-ghost';
      no.textContent = document.body.dataset.tCancel || 'Cancel';
      const yes = document.createElement('button');
      yes.type = 'button';
      yes.className = 'btn btn-danger';
      yes.textContent = document.body.dataset.tConfirm || 'Confirm';
      row.append(no, yes);
      confirmBox.append(text, row);
      document.body.append(confirmBox);
      no.addEventListener('click', () => confirmBox.close());
      yes.addEventListener('click', () => {
        confirmBox.close();
        if (confirmBox.onYes) confirmBox.onYes();
      });
      // Un clic sur le fond ferme la fenêtre.
      confirmBox.addEventListener('click', (e) => {
        if (e.target === confirmBox) confirmBox.close();
      });
    }
    confirmBox.querySelector('.confirm-text').textContent = message;
    confirmBox.onYes = onYes;
    confirmBox.showModal();
    confirmBox.querySelector('.btn-ghost').focus();
  };
  document.addEventListener('submit', (event) => {
    const form = event.target;
    const message = form.dataset.confirm;
    if (!message || form.dataset.confirmed) return;
    event.preventDefault();
    if (typeof HTMLDialogElement === 'undefined') {
      if (window.confirm(message)) {
        form.dataset.confirmed = '1';
        form.submit();
      }
      return;
    }
    const submitter = event.submitter;
    askConfirm(message, () => {
      form.dataset.confirmed = '1';
      if (form.requestSubmit) form.requestSubmit(submitter || undefined);
      else form.submit();
    });
  });
  for (const select of $$('[data-autosubmit]')) {
    select.addEventListener('change', () => select.form.submit());
  }

  /* ---------- Images : réduction avant envoi ---------- */

  // Une photo de téléphone pèse plusieurs mégaoctets ; on la ramène à une
  // taille d'écran avant de l'envoyer. Les GIF partent tels quels pour
  // garder leur animation.
  async function shrink(file, max, square) {
    if (file.type === 'image/gif' && !square) return file;
    const bitmap = await createImageBitmap(file);
    let { width, height } = bitmap;
    let sx = 0;
    let sy = 0;
    let sw = width;
    let sh = height;
    if (square) {
      const side = Math.min(width, height);
      sx = (width - side) / 2;
      sy = (height - side) / 2;
      sw = sh = side;
      width = height = max;
    } else {
      const scale = Math.min(1, max / Math.max(width, height));
      if (scale === 1 && file.size < 900 * 1024) return file;
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
    return blob || file;
  }

  /* ---------- Éditeur ---------- */

  function insert(area, text, selectFrom, selectTo) {
    const start = area.selectionStart;
    area.setRangeText(text, start, area.selectionEnd, 'end');
    if (selectFrom !== undefined) area.setSelectionRange(start + selectFrom, start + selectTo);
    area.focus();
    area.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function wrap(area, before, after, placeholder) {
    const chosen = area.value.slice(area.selectionStart, area.selectionEnd) || placeholder;
    insert(area, before + chosen + after, before.length, before.length + chosen.length);
  }

  function prefixLines(area, prefix) {
    const chosen = area.value.slice(area.selectionStart, area.selectionEnd) || '';
    const atLineStart = area.selectionStart === 0 || area.value[area.selectionStart - 1] === '\n';
    const text = (chosen || ' ').split('\n').map((line) => prefix + line.trimStart()).join('\n');
    insert(area, (atLineStart ? '' : '\n') + text);
  }

  const actions = {
    bold: (a) => wrap(a, '**', '**', 'texte'),
    italic: (a) => wrap(a, '*', '*', 'texte'),
    link: (a) => wrap(a, '[', '](https://)', 'lien'),
    code: (a) => {
      const chosen = a.value.slice(a.selectionStart, a.selectionEnd);
      if (chosen.includes('\n')) wrap(a, '```\n', '\n```', '');
      else wrap(a, '`', '`', 'code');
    },
    quote: (a) => prefixLines(a, '> '),
    list: (a) => prefixLines(a, '- '),
  };

  for (const editor of $$('[data-editor]')) {
    const area = $('textarea', editor);
    const preview = $('[data-preview]', editor);
    const fileInput = $('[data-file]', editor);
    const suggest = $('[data-suggest]', editor);

    let sent = 0;
    async function upload(file) {
      if (!file || !file.type.startsWith('image/')) return;
      // Un repère par fichier : plusieurs envois simultanés ne se mélangent pas.
      const marker = `![${area.dataset.uploading} ${++sent}]()`;
      insert(area, marker);
      try {
        const blob = await shrink(file, 1920, false);
        const { url } = await api('/api/upload', { raw: blob, type: blob.type || file.type });
        area.value = area.value.replace(marker, () => `![image](${url})\n`);
      } catch (err) {
        area.value = area.value.replace(marker, '');
        toast(err.message.length > 3 ? err.message : area.dataset.uploadError, true);
      }
      area.dispatchEvent(new Event('input', { bubbles: true }));
    }

    $('[data-tools]', editor).addEventListener('click', (event) => {
      const button = event.target.closest('[data-md]');
      if (!button) return;
      if (button.dataset.md === 'image') fileInput.click();
      else if (button.dataset.md === 'video') {
        // Un lien seul sur sa ligne : le rendu en fait un lecteur.
        const before = area.value.slice(0, area.selectionStart).replace(/\s+$/, '');
        const after = area.value.slice(area.selectionEnd).replace(/^\s+/, '');
        const link = 'https://youtu.be/';
        area.value = (before ? before + '\n\n' : '') + link + (after ? '\n\n' + after : '');
        const at = (before ? before.length + 2 : 0) + link.length;
        area.focus();
        area.setSelectionRange(at, at);
        area.dispatchEvent(new Event('input', { bubbles: true }));
      }
      else actions[button.dataset.md](area);
    });
    fileInput.addEventListener('change', () => {
      upload(fileInput.files[0]);
      fileInput.value = '';
    });
    area.addEventListener('paste', (event) => {
      const file = [...event.clipboardData.files].find((f) => f.type.startsWith('image/'));
      if (file) {
        event.preventDefault();
        upload(file);
      }
    });
    editor.addEventListener('dragover', (event) => {
      if ([...event.dataTransfer.types].includes('Files')) {
        event.preventDefault();
        editor.classList.add('is-drop');
      }
    });
    editor.addEventListener('dragleave', () => editor.classList.remove('is-drop'));
    editor.addEventListener('drop', (event) => {
      editor.classList.remove('is-drop');
      const dropped = [...event.dataTransfer.files];
      // Sans cela, le navigateur ouvre le fichier déposé et quitte la page.
      if (dropped.length > 0) event.preventDefault();
      const files = dropped.filter((f) => f.type.startsWith('image/'));
      if (files.length === 0) return;
      files.slice(0, 4).forEach(upload);
    });

    area.addEventListener('keydown', (event) => {
      const mod = event.ctrlKey || event.metaKey;
      if (!suggest.hidden && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) {
        event.preventDefault();
        const items = $$('li', suggest);
        let at = items.findIndex((li) => li.classList.contains('on'));
        if (event.key === 'Escape') return void (suggest.hidden = true);
        if (event.key === 'ArrowDown') at = (at + 1) % items.length;
        else if (event.key === 'ArrowUp') at = (at - 1 + items.length) % items.length;
        else return pick(items[at]);
        items.forEach((li, i) => li.classList.toggle('on', i === at));
        return;
      }
      if (mod && event.key === 'Enter') area.form.requestSubmit();
      else if (mod && event.key.toLowerCase() === 'b') (event.preventDefault(), actions.bold(area));
      else if (mod && event.key.toLowerCase() === 'i') (event.preventDefault(), actions.italic(area));
      else if (mod && event.key.toLowerCase() === 'k') (event.preventDefault(), actions.link(area));
    });

    // Mentions : la liste s'ouvre dès qu'on tape @ suivi d'une lettre.
    let lookup = 0;
    function pick(item) {
      if (!item) return;
      const head = area.value.slice(0, area.selectionStart).replace(/@[\w-]*$/, `@${item.textContent} `);
      area.value = head + area.value.slice(area.selectionStart);
      area.setSelectionRange(head.length, head.length);
      suggest.hidden = true;
      area.focus();
    }
    area.addEventListener('input', () => {
      const match = /(?:^|\s)@([\w-]{1,20})$/.exec(area.value.slice(0, area.selectionStart));
      if (!match) return void (suggest.hidden = true);
      const ticket = ++lookup;
      fetch(`/api/users?q=${encodeURIComponent(match[1])}`, { credentials: 'same-origin' })
        .then((res) => (res.ok ? res.json() : []))
        .then((users) => {
          if (ticket !== lookup) return;
          suggest.replaceChildren(
            ...users.map((u, i) => {
              const li = document.createElement('li');
              li.textContent = u.username;
              if (i === 0) li.className = 'on';
              return li;
            })
          );
          suggest.hidden = users.length === 0;
        })
        .catch(() => {});
    });
    suggest.addEventListener('mousedown', (event) => {
      event.preventDefault();
      pick(event.target.closest('li'));
    });
    area.addEventListener('blur', () => setTimeout(() => (suggest.hidden = true), 150));

    for (const tab of $$('[data-tab]', editor)) {
      tab.addEventListener('click', async () => {
        const showPreview = tab.dataset.tab === 'preview';
        for (const other of $$('[data-tab]', editor)) {
          other.classList.toggle('on', other === tab);
          other.setAttribute('aria-selected', String(other === tab));
        }
        area.hidden = showPreview;
        preview.hidden = !showPreview;
        if (!showPreview) return area.focus();
        preview.textContent = '';
        if (!area.value.trim()) return;
        try {
          // Le HTML vient du serveur, qui est le seul à rendre le Markdown.
          preview.innerHTML = (await api('/api/preview', { body: { body: area.value } })).html;
        } catch (err) {
          preview.textContent = err.message;
        }
      });
    }

    // Envoyer depuis l'aperçu : on revient à l'écriture, sinon le champ
    // obligatoire, masqué, bloque l'envoi sans rien dire.
    area.form.addEventListener('submit', () => { if (area.hidden) $('[data-tab=write]', editor).click(); }, true);

    // Brouillon : ce qui est tapé survit à une fermeture d'onglet.
    const key = area.form.dataset.draft && `draft:${area.form.dataset.draft}`;
    if (key) {
      try {
        if (sessionStorage.getItem('draft:sent') === key) {
          // Revenu sur le même formulaire : rempli par le serveur, c'est une
          // erreur de validation et le brouillon reste ; vide, c'est publié.
          if (area.value) sessionStorage.setItem('draft:sent', `${key}#kept`);
          else localStorage.removeItem(key);
        }
        if (!area.value && localStorage.getItem(key)) area.value = localStorage.getItem(key);
        area.addEventListener('input', () => {
          if (area.value) localStorage.setItem(key, area.value);
          else localStorage.removeItem(key);
        });
        // Le brouillon n'est effacé qu'une fois le message réellement publié :
        // à l'envoi on note la clé, et la page suivante l'efface si elle n'est
        // pas revenue sur ce même formulaire (erreur de validation, limite).
        area.form.addEventListener('submit', () => sessionStorage.setItem('draft:sent', key));
      } catch {
        /* pas de stockage : pas de brouillon */
      }
    }
  }

  /* ---------- Citer ---------- */

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-quote]');
    if (!button) return;
    const post = button.closest('.post');
    const area = $('#reply textarea');
    if (!post || !area) return;
    const picked = String(window.getSelection());
    const inside = picked && post.contains(window.getSelection().anchorNode);
    const source = (inside ? picked : $('.md', post).dataset.raw).trim();
    const quoted = source.split('\n').map((line) => `> ${line}`).join('\n');
    const lead = area.value && !area.value.endsWith('\n\n') ? '\n\n' : '';
    if (area.hidden) $('[data-tab=write]', area.closest('[data-editor]')).click();
    area.setSelectionRange(area.value.length, area.value.length);
    insert(area, `${lead}> **@${post.dataset.author}**\n${quoted}\n\n`);
    area.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });

  /* ---------- Réactions ---------- */

  function drawReactions(box, list) {
    for (const old of $$(':scope > .react', box)) old.remove();
    const anchor = $('.react-add', box);
    for (const r of list) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `react${r.mine ? ' on' : ''}`;
      button.dataset.emoji = r.emoji;
      const face = document.createElement('span');
      face.textContent = r.emoji;
      const count = document.createElement('b');
      count.textContent = r.count;
      button.append(face, count);
      box.insertBefore(button, anchor);
    }
  }
  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-reacts] [data-emoji]');
    if (!button || !me) return;
    const box = button.closest('[data-reacts]');
    const picker = button.closest('details');
    if (picker) picker.open = false;
    try {
      const { reactions } = await api(`/p/${box.dataset.reacts}/react`, { body: { emoji: button.dataset.emoji } });
      drawReactions(box, reactions);
    } catch (err) {
      toast(err.message, true);
    }
  });

  /* ---------- Photo de profil ---------- */

  const avatarBox = $('[data-avatar]');
  if (avatarBox) {
    $('[data-avatar-file]', avatarBox).addEventListener('change', async (event) => {
      const file = event.target.files[0];
      if (!file) return;
      try {
        const blob = await shrink(file, 256, true);
        await api('/api/avatar', { raw: blob, type: blob.type || file.type });
        location.reload();
      } catch (err) {
        toast(err.message.length > 3 ? err.message : avatarBox.dataset.error, true);
      }
    });
  }

  /* ---------- Temps réel ---------- */

  const channels = document.body.dataset.live;
  if ((me || channels) && 'EventSource' in window) {
    // Un navigateur n'ouvre que six connexions par site : un flux gardé par
    // chaque onglet ouvert finirait par bloquer tout le reste. Seul l'onglet
    // affiché écoute ; les autres libèrent leur connexion.
    const badge = $('[data-unread]');
    const bar = $('[data-newposts]');
    const reveal = (event) => {
      const data = JSON.parse(event.data);
      if (bar && data.userId !== me) bar.hidden = false;
    };
    let source = null;
    const listen = () => {
      if (source || document.hidden) return;
      source = new EventSource(`/live${channels ? `?${channels}` : ''}`);
      source.addEventListener('notify', (event) => {
        const { unread } = JSON.parse(event.data);
        if (!badge) return;
        badge.textContent = unread > 99 ? '99+' : unread;
        badge.hidden = unread === 0;
      });
      source.addEventListener('post', reveal);
      source.addEventListener('message', reveal);
    };
    const release = () => {
      if (source) source.close();
      source = null;
    };
    document.addEventListener('visibilitychange', () => (document.hidden ? release() : listen()));
    // Le navigateur garde les pages en mémoire : on libère le flux en partant.
    window.addEventListener('pagehide', release);
    window.addEventListener('pageshow', listen);
    listen();
  }

  /* ---------- Vidéos ---------- */

  // La vidéo n'est demandée à YouTube qu'au clic : rien n'est chargé avant.
  document.addEventListener('click', (event) => {
    const card = event.target.closest('a.yt[data-yt]');
    if (!card || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const frame = document.createElement('iframe');
    frame.className = 'yt';
    frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(card.dataset.yt)}?autoplay=1&rel=0`;
    frame.title = 'YouTube';
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    card.replaceWith(frame);
  });

  /* ---------- Mouvement ---------- */

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hover = matchMedia('(hover: hover)').matches;
  const topbar = $('.topbar');
  const hero = $('[data-hero]');

  // Titre du bandeau : chaque mot monte de derrière sa ligne, l'un après l'autre.
  const title = $('[data-split]');
  if (title) {
    const text = title.textContent.trim();
    title.setAttribute('aria-label', text);
    title.replaceChildren(
      ...text.split(/\s+/).flatMap((word, i) => {
        const mask = document.createElement('span');
        const inner = document.createElement('span');
        mask.className = 'w';
        mask.setAttribute('aria-hidden', 'true');
        inner.textContent = word;
        inner.style.transitionDelay = `${0.1 + i * 0.07}s`;
        mask.append(inner);
        return i ? [' ', mask] : [mask];
      })
    );
    if (!calm) {
      title.classList.add('is-split');
      requestAnimationFrame(() => requestAnimationFrame(() => title.classList.add('is-in')));
    }
  }

  // Défilement : la barre prend son ombre, et le train du bandeau avance
  // sur sa voie à mesure qu'on descend.
  let queued = false;
  function onScroll() {
    queued = false;
    const y = window.scrollY;
    topbar.classList.toggle('is-scrolled', y > 8);
    if (hero && !calm) {
      const h = hero.offsetHeight;
      if (y <= h) hero.style.setProperty('--p', (y / h).toFixed(4));
    }
  }
  addEventListener(
    'scroll',
    () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(onScroll);
      }
    },
    { passive: true }
  );
  onScroll();

  // Cartes photo : elles s'inclinent vers le pointeur.
  if (hover && !calm) {
    for (const el of $$('[data-tilt]')) {
      el.addEventListener('pointermove', (e) => {
        const r = el.getBoundingClientRect();
        el.style.setProperty('--ry', `${(((e.clientX - r.left) / r.width - 0.5) * 5).toFixed(2)}deg`);
        el.style.setProperty('--rx', `${((0.5 - (e.clientY - r.top) / r.height) * 5).toFixed(2)}deg`);
      });
      el.addEventListener('pointerleave', () => {
        el.style.setProperty('--rx', '0deg');
        el.style.setProperty('--ry', '0deg');
      });
    }
  }

  // Compteurs du bandeau : ils montent jusqu'à leur valeur.
  if (!calm) {
    const fmt = new Intl.NumberFormat(document.documentElement.lang);
    for (const el of $$('[data-count]')) {
      const target = Number(el.dataset.count) || 0;
      if (target < 2) continue;
      const start = performance.now() + 500;
      el.textContent = '0';
      const step = (now) => {
        const t = Math.min(1, Math.max(0, (now - start) / 1400));
        el.textContent = fmt.format(Math.round(target * (1 - Math.pow(1 - t, 4))));
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }

  // Entrée au défilement, réservée aux blocs de présentation : les messages,
  // les listes de sujets et les membres s'affichent tout de suite, sans effet.
  // Seuls les blocs encore hors écran sont préparés,
  // ce qui est déjà visible ne clignote pas.
  if (!calm && 'IntersectionObserver' in window) {
    const blocks = $$(
      '.sec-head, .ptile, .group, .cta, .footer-col, .footer-brand, .tile'
    ).filter((el) => el.getBoundingClientRect().top > innerHeight * 0.92);
    const seen = new IntersectionObserver(
      (entries) => {
        let n = 0;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.style.transitionDelay = `${n++ * 80}ms`;
          entry.target.classList.add('in');
          seen.unobserve(entry.target);
          entry.target.addEventListener('transitionend', () => { entry.target.classList.remove('rv', 'in'); entry.target.style.transitionDelay = ''; }, { once: true });
        }
      },
      { rootMargin: '0px 0px -8% 0px' }
    );
    for (const el of blocks) {
      el.classList.add('rv');
      seen.observe(el);
    }
  }
})();

// Brouillon envoyé depuis un autre formulaire (nouveau sujet) : on l'efface une
// fois arrivé ailleurs, sauf sur une page d'erreur où rien n'a été publié.
setTimeout(() => {
  try {
    const sent = sessionStorage.getItem('draft:sent');
    if (!sent) return;
    if (!sent.endsWith('#kept') && !document.querySelector('.lost')) localStorage.removeItem(sent);
    sessionStorage.removeItem('draft:sent');
  } catch {
    /* pas de stockage */
  }
}, 0);

// Code de garantie : les tirets se posent tout seuls pendant la saisie (MC-XXXX-XXXX-XXXX).
(function () {
  var input = document.querySelector('.activate-input');
  if (!input) return;
  var clean = function (text) {
    return text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  };
  function format(raw, trailing) {
    // Avec « MC » en tête : MC puis trois groupes de quatre ; sinon les trois groupes seuls.
    var head = raw.slice(0, 2) === 'MC' ? 2 : 0;
    raw = raw.slice(0, head + 12);
    var out = '';
    for (var i = 0; i < raw.length; i++) {
      if (i && i >= head && (i - head) % 4 === 0) out += '-';
      out += raw[i];
    }
    var full = raw.length === head + 12;
    if (trailing && !full && raw.length && raw.length >= head && (raw.length - head) % 4 === 0) out += '-';
    return out;
  }
  function apply(event) {
    var deleting = event && /^delete/.test(event.inputType || '');
    var caret = input.selectionStart == null ? input.value.length : input.selectionStart;
    var atEnd = caret >= input.value.length;
    var before = clean(input.value.slice(0, caret)).length;
    var next = format(clean(input.value), !deleting);
    input.value = next;
    if (document.activeElement !== input) return;
    var pos = next.length;
    if (!atEnd) {
      pos = 0;
      for (var seen = 0; pos < next.length && seen < before; pos++) if (next[pos] !== '-') seen++;
    }
    input.setSelectionRange(pos, pos);
  }
  input.addEventListener('input', apply);
  apply();
})();
