// Modo "mobile leve": telas <= 760px dispensam efeitos decorativos pesados (wallpaper borrado dos cards etc.)
var __MOBILE_LITE = !!(window.matchMedia && window.matchMedia('(max-width: 760px)').matches);

// Entradas do campo "mal" que NÃO são temporadas (não têm nota/episódios):
//  - { spacer: true, text: "..." } -> divisor com espaço + texto
//  - { text: "..." }               -> só o texto, sem espaço extra
function isMalDividerEntry(entry) {
  if (!entry) return false;
  if (entry.spacer) return true;
  return !entry.label && typeof entry.text === 'string' && entry.text.trim() !== '';
}

if ('scrollRestoration' in history) {
    history.scrollRestoration = 'manual';
  }

  document.addEventListener("DOMContentLoaded", async function() {
    // No Next Season Map, o "II" que vem depois de "Season X" usa Times New Roman.
    // O helper é compartilhado pelo lightbox, pelos cards e pela busca.
    function formatNextSeasonText(text) {
      return String(text ?? '').replace(
        /(\bSeason\s+\d+\s+)(II)\b/gi,
        '$1<span style="font-family: Times New Roman, Times, serif;">$2</span>'
      );
    }

    // ── Trava de scroll compartilhada por todos os drawers/lightbox ──
    // Importante: NUNCA muda "overflow" de html/body. Em vez disso, fixa o
    // body na posição atual (position:fixed + top negativo). Como a
    // propriedade "overflow" nunca é tocada, o navegador nunca recalcula a
    // presença/ausência da scrollbar nativa, então a largura da página
    // (e dos cards) nunca muda ao abrir/fechar um drawer, em nenhum navegador.
    let __scrollLockCount = 0;
    let __scrollLockY = 0;

    function lockBodyScroll() {
      if (__scrollLockCount === 0) {
        __scrollLockY = window.scrollY || window.pageYOffset || 0;
        document.body.style.position = 'fixed';
        document.body.style.top = (-__scrollLockY) + 'px';
        document.body.style.left = '0';
        document.body.style.right = '0';
        document.body.style.width = '100%';
      }
      __scrollLockCount++;
    }

    function unlockBodyScroll(skipRestore) {
      __scrollLockCount = Math.max(0, __scrollLockCount - 1);
      if (__scrollLockCount === 0) {
        document.body.style.position = '';
        document.body.style.top = '';
        document.body.style.left = '';
        document.body.style.right = '';
        document.body.style.width = '';
        // Quando quem chamou já sabe que vai rolar a página pra outro lugar
        // em seguida (ex.: clique num resultado da busca que leva pra um
        // card específico), pular esse scrollTo evita uma corrida no
        // mobile: remover o position:fixed dispara um reflow que alguns
        // navegadores mobile aplicam de forma meio assíncrona, então esse
        // scrollTo "restaurando a posição antiga" às vezes só é efetivado
        // DEPOIS do scroll intencional pro card, cancelando ele e jogando
        // a página de volta pro topo da lista/categoria.
        if (!skipRestore) window.scrollTo(0, __scrollLockY);
      }
    }

    // Uma navegação intencional (busca/tag/calendário) vai definir uma
    // posição nova logo em seguida. Garante que nenhuma trava residual do
    // drawer ou lightbox continue segurando o body em fixed.
    function releaseBodyScrollForNavigation() {
      __scrollLockCount = 0;
      document.body.style.position = '';
      document.body.style.top = '';
      document.body.style.left = '';
      document.body.style.right = '';
      document.body.style.width = '';
    }

    // Cache dos pôsteres verticais usados pelo poster lightbox. No mobile
    // os cards exibem thumbs horizontais leves; sem este aquecimento, o
    // arquivo vertical só começava a baixar depois do clique.
    const __lightboxPosterCache = new Map();

    function preloadLightboxPoster(src, priority = 'auto') {
      const cleanSrc = String(src || '').trim();
      if (!cleanSrc) return Promise.resolve(false);

      const cached = __lightboxPosterCache.get(cleanSrc);
      if (cached) {
        if (priority === 'high' && cached.image && 'fetchPriority' in cached.image) {
          cached.image.fetchPriority = 'high';
        }
        return cached.promise;
      }

      const image = new Image();
      image.decoding = 'async';
      if ('fetchPriority' in image) image.fetchPriority = priority;

      const entry = { image, loaded: false, promise: null };
      let settlePreload;
      entry.promise = new Promise(resolve => {
        settlePreload = resolve;
        image.onload = () => {
          entry.loaded = true;
          if (__lightboxPosterCache.size > 36) {
            for (const [key, older] of __lightboxPosterCache) {
              if (key !== cleanSrc && older.loaded) __lightboxPosterCache.delete(key);
              if (__lightboxPosterCache.size <= 36) break;
            }
          }
          resolve(true);
        };
        image.onerror = () => { __lightboxPosterCache.delete(cleanSrc); resolve(false); };
      });
      __lightboxPosterCache.set(cleanSrc, entry);
      image.src = cleanSrc;

      if (image.complete && image.naturalWidth > 0) {
        entry.loaded = true;
        queueMicrotask(() => settlePreload(true));
      }
      return entry.promise;
    }

    // Começa o download no pointerdown/touchstart, antes do evento click.
    // Mesmo quando ainda não der tempo de concluir, isso elimina uma parte
    // importante da latência de abertura em conexões móveis.
    function preloadLightboxPosterFromEvent(event) {
      const item = event.target.closest('.anime-item');
      if (!item) return;
      const img = item.querySelector('.poster-wrap img.thumb');
      const src = img && img.getAttribute('data-poster-src');
      if (src) preloadLightboxPoster(src, 'high');
    }
    document.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'touch') return;
      preloadLightboxPosterFromEvent(event);
    }, { capture: true, passive: true });
    // No touch, 'pointerdown' acima é ignorado de propósito (senão todo
    // toque de scroll dispararia downloads à toa); por isso o touchstart
    // cobre o toque intencional, igual já é feito pro preload do banner.
    document.addEventListener('touchstart', preloadLightboxPosterFromEvent, { capture: true, passive: true });

    // ── Lightbox: amplia a imagem do card ao clicar nela ──
    (function initPosterLightbox() {
      const lightbox = document.getElementById('posterLightbox');
      const lightboxAmbient = document.getElementById('posterLightboxAmbient');
      const lightboxBanner = document.getElementById('posterLightboxBanner');
      const lightboxBannerImg = document.getElementById('posterLightboxBannerImg');
      const lightboxBannerImgBlur = document.getElementById('posterLightboxBannerImgBlur');
      const lightboxImg = document.getElementById('posterLightboxImg');
      const lightboxHeroRank = document.getElementById('posterLightboxHeroRank');
      const lightboxTitle = document.getElementById('posterLightboxTitle');
      const lightboxList = document.getElementById('posterLightboxList');

      // Mobile: quando a tag "Watching Now" combinada com a temporada ocupa a
      // linha inteira (100%), mostra "Watching Now: Fall Season 2026" em vez
      // de só a temporada. Mede a largura real depois do layout, então
      // funciona em qualquer combinação de tags e ao redimensionar a tela.
      function updateWatchingFullLabel() {
        if (!lightboxList) return;
        const tags = Array.from(lightboxList.querySelectorAll('.list-tag-split[data-mode="watching"]'));
        tags.forEach(t => t.classList.remove('list-tag-full-label'));
        if (!tags.length || !window.matchMedia('(max-width: 760px)').matches) return;
        const fullLabel = Array.from(tags[0].querySelectorAll('.list-tag-part'))
          .map(p => p.textContent.trim()).filter(Boolean).join(' ');
        if (!fullLabel) return;
        const cs = getComputedStyle(lightboxList);
        const rowWidth = lightboxList.getBoundingClientRect().width
          - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
        const tagWidth = tags[0].getBoundingClientRect().width;
        if (rowWidth > 0 && tagWidth >= rowWidth - 4) {
          tags.forEach(t => {
            t.dataset.fullLabel = Array.from(t.querySelectorAll('.list-tag-part'))
              .map(p => p.textContent.trim()).filter(Boolean).join(' ');
            t.classList.add('list-tag-full-label');
          });
        }
      }
      if (lightboxList && typeof ResizeObserver === 'function') {
        new ResizeObserver(() => requestAnimationFrame(updateWatchingFullLabel)).observe(lightboxList);
      }
      window.addEventListener('resize', () => requestAnimationFrame(updateWatchingFullLabel), { passive: true });
      const lightboxCharacters = document.getElementById('posterLightboxCharacters');
      const lightboxAnnounce = document.getElementById('posterLightboxAnnounce');
      const lightboxMeta = document.getElementById('posterLightboxMeta');
      const lightboxMal = document.getElementById('posterLightboxMal');
      const lightboxMoreInfo = document.getElementById('posterLightboxMoreInfo');
      const lightboxMediaWatchNow = document.getElementById('posterLightboxMediaWatchNow');
      const lightboxInfo = document.getElementById('posterLightboxInfo');
      const lightboxSimpleCategory = document.getElementById('posterLightboxSimpleCategory');
      const lightboxMediaCategory = document.getElementById('posterLightboxMediaCategory');
      const lightboxSimpleCaption = document.getElementById('posterLightboxSimpleCaption');
      const lightboxSimpleLink = document.getElementById('posterLightboxSimpleLink');
      const calendarBtn = document.getElementById('posterLightboxCalendar');
      const randomPlanBtn = document.getElementById('randomPlanBtn');
      const randomizerLightboxBtn = document.getElementById('posterLightboxRandomizer');
      const soundBtn = document.getElementById('posterLightboxSound');
      // O mini player não faz mais parte da fileira de botões do topo.
      // Mantém o elemento dentro do lightbox, mas separado do calendário/busca.
      if (lightbox && soundBtn) lightbox.appendChild(soundBtn);

      function updateStudioSeparators(list) {
        if (!list) return;
        const studioItem = list.closest('.rank-meta-item--studios');
        const allRows = Array.from(list.querySelectorAll('.rank-meta-studio-row'));
        const isExpanded = studioItem?.classList.contains('is-meta-expanded');

        // Recomeça do zero: mostra tudo antes de medir, senão a medição
        // herdaria o corte da rodada anterior.
        allRows.forEach(row => {
          row.classList.remove('studio-row-hidden', 'studio-row-truncated');
          row.style.removeProperty('max-width');
        });
        // Mede o overflow natural sem o indicador "+N" ocupando espaço.
        studioItem?.classList.remove('has-hidden-studio-rows');
        delete list.dataset.moreLabel;

        const naturallyOverflows =
          list.scrollHeight > list.clientHeight + 1 ||
          list.scrollWidth > list.clientWidth + 1;
        studioItem?.classList.toggle('has-hidden-studio-rows', naturallyOverflows);

        if (naturallyOverflows && !isExpanded) {
          // Mede da esquerda pra direita (independente do alinhamento
          // final) pra decidir quais estúdios cabem inteiros, com o
          // espaço do "MORE" já descontado. Qualquer um que não caiba
          // por completo some junto dos que vêm depois dele, em vez de
          // aparecer cortado no meio do nome.
          list.classList.add('studio-list-measuring');
          const listRect = list.getBoundingClientRect();
          const listPaddingRight = parseFloat(getComputedStyle(list).paddingRight) || 0;
          // Reserva o espaço do indicador "+N", que agora fica na mesma
          // linha dos estúdios (pill ~30px + gap de 10px).
          const MORE_PILL_RESERVE = 44;
          const availableRight = listRect.right - listPaddingRight - MORE_PILL_RESERVE - 4;
          let lastVisibleIndex = -1;
          allRows.forEach((row, idx) => {
            if (row.getBoundingClientRect().right <= availableRight) lastVisibleIndex = idx;
          });
          if (lastVisibleIndex === -1) {
            lastVisibleIndex = 0;
            // Nem o primeiro estúdio cabe inteiro (célula estreita, como no
            // layout alternativo): ele fica visível, mas o nome é cortado com
            // reticências no espaço que sobra antes do "+N", em vez de vazar
            // pra fora da célula e passar por baixo do indicador.
            const first = allRows[0];
            if (first) {
              const maxW = Math.max(24, Math.floor(availableRight - first.getBoundingClientRect().left));
              first.classList.add('studio-row-truncated');
              first.style.maxWidth = `${maxW}px`;
            }
          }
          allRows.forEach((row, idx) => {
            row.classList.toggle('studio-row-hidden', idx > lastVisibleIndex);
          });
          list.classList.remove('studio-list-measuring');
          const hiddenCount = allRows.filter(row => row.classList.contains('studio-row-hidden')).length;
          list.dataset.moreLabel = hiddenCount > 0 ? `+${hiddenCount}` : '…';
        }

        const rows = allRows.filter(row =>
          !row.classList.contains('studio-row-hidden') && getComputedStyle(row).display !== 'none'
        );
        let previousCenterY = null;
        rows.forEach(row => {
          const rect = row.getBoundingClientRect();
          const centerY = rect.top + rect.height / 2;
          const sharesLineWithPrevious = previousCenterY !== null && Math.abs(centerY - previousCenterY) < 3;
          row.classList.toggle('has-inline-studio-separator', sharesLineWithPrevious);
          previousCenterY = centerY;
        });
      }

      const studioSeparatorResizeObserver = typeof ResizeObserver === 'function'
        ? new ResizeObserver(entries => entries.forEach(entry => updateStudioSeparators(entry.target)))
        : null;

      // Mobile (layout em 2 linhas): se o Rewatch aberto não couber na linha 2,
      // ele ganha .is-meta-tall e passa a cobrir também a linha do Studio.
      function updateRewatchTall() {
        if (!lightboxMeta) return;
        const item = lightboxMeta.querySelector('.rank-meta-item--rewatch.is-meta-expanded');
        lightboxMeta.querySelectorAll('.rank-meta-item--rewatch.is-meta-tall').forEach(el => {
          if (el !== item) el.classList.remove('is-meta-tall');
        });
        if (!item) return;
        const isMobileTwoRows = window.matchMedia?.('(max-width: 760px)').matches
          && !lightboxMeta.classList.contains('rank-meta--compact');
        if (!isMobileTwoRows) {
          item.classList.remove('is-meta-tall');
          return;
        }
        // Mede na altura de 1 linha (sem .is-meta-tall) pra decidir se cabe.
        item.classList.remove('is-meta-tall');
        const cs = getComputedStyle(item);
        const gap = parseFloat(cs.rowGap) || 0;
        const kids = Array.from(item.children);
        const contentH = kids.reduce((sum, el) => sum + el.scrollHeight, 0)
          + gap * Math.max(0, kids.length - 1)
          + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
        if (contentH > item.clientHeight + 1) item.classList.add('is-meta-tall');
      }

      function refreshStudioSeparators() {
        lightboxMeta?.querySelectorAll('.rank-meta-studio-list').forEach(list => updateStudioSeparators(list));
        updateRewatchTall();
      }
      window.addEventListener('resize', () => requestAnimationFrame(refreshStudioSeparators), { passive: true });

      // Expande/retrai Studio / Rewatch dentro de um bloco .rank-meta.
      // Usado no posterlightbox normal e na cópia do layout alternativo.
      function bindMetaExpand(metaEl, refresh) {
        if (!metaEl) return;
        metaEl.addEventListener('click', (event) => {
          // Arrastar para selecionar/copiar não deve fechar o campo aberto.
          if (window.getSelection?.().toString()) return;

          const expandableItem = event.target.closest('.rank-meta-item--studio, .rank-meta-item--rewatch, .rank-meta-item--season.rank-meta-item--studios');
          const expandedItem = metaEl.querySelector('.rank-meta-item.is-meta-expanded');

          // Retração animada: toca a animação de saída e só então remove as classes.
          const collapseMeta = (item) => {
            if (!item) {
              metaEl.classList.remove('is-meta-expanded');
              requestAnimationFrame(refresh);
              return;
            }
            if (item.classList.contains('is-meta-collapsing')) return;
            const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
            if (reduceMotion) {
              metaEl.classList.remove('is-meta-expanded');
              item.classList.remove('is-meta-expanded', 'is-meta-tall');
              requestAnimationFrame(refresh);
              return;
            }
            item.classList.add('is-meta-collapsing');
            metaEl.classList.add('is-meta-collapsing-all');
            setTimeout(() => {
              item.classList.remove('is-meta-collapsing', 'is-meta-expanded', 'is-meta-tall');
              metaEl.classList.remove('is-meta-collapsing-all', 'is-meta-expanded');
              requestAnimationFrame(refresh);
            }, 200);
          };

          if (metaEl.classList.contains('is-meta-collapsing-all')) return;

          if (!expandableItem) {
            collapseMeta(expandedItem);
            return;
          }

          if (expandedItem === expandableItem) {
            collapseMeta(expandableItem);
            return;
          }

          expandedItem?.classList.remove('is-meta-expanded', 'is-meta-tall');
          expandableItem.classList.add('is-meta-expanded');
          metaEl.classList.add('is-meta-expanded');
          requestAnimationFrame(refresh);
        });
      }
      bindMetaExpand(lightboxMeta, refreshStudioSeparators);
      const searchBtn = document.getElementById('posterLightboxSearch');
      const closeBtn = document.getElementById('posterLightboxClose');
      const lightboxFigure = lightbox && lightbox.querySelector('.poster-lightbox-figure');
      const lightboxScrollIndicator = document.getElementById('posterLightboxScrollIndicator');
      if (!lightbox || !lightboxImg || !closeBtn) return;

      // ── Layout alternativo do posterlightbox (somente desktop) ──
      // O botão só aparece depois que background/<id>.webp E anime-logo/<id>.webp
      // forem carregados com sucesso. O id do card é o nome-base dos dois arquivos.
      const newPosterStyleBtn = document.createElement('button');
      newPosterStyleBtn.type = 'button';
      newPosterStyleBtn.className = 'poster-lightbox-new-style-toggle';
      newPosterStyleBtn.setAttribute('aria-label', 'Alternar layout do pôster');
      newPosterStyleBtn.setAttribute('aria-pressed', 'false');
      newPosterStyleBtn.setAttribute('aria-hidden', 'true');
      newPosterStyleBtn.tabIndex = -1;
      newPosterStyleBtn.dataset.tooltip = 'Alternate Poster Layout  (A)';
      newPosterStyleBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="1.8"></rect><path d="M3 10h18M9 10v10"></path><path d="M13 14h5M13 17h5"></path></svg>';
      (searchBtn && searchBtn.parentNode ? searchBtn.parentNode : lightbox)
        .insertBefore(newPosterStyleBtn, searchBtn || null);

      const newPosterStyleView = document.createElement('section');
      newPosterStyleView.className = 'new-posterlightbox-view';
      newPosterStyleView.setAttribute('aria-hidden', 'true');
      newPosterStyleView.innerHTML = `
        <div class="new-posterlightbox-blur"><img class="new-posterlightbox-blur-img" alt="" aria-hidden="true"></div>
        <div class="new-posterlightbox-background"><img class="new-posterlightbox-background-img" alt="" aria-hidden="true"></div>
        <div class="new-posterlightbox-shade"></div>
        <div class="new-posterlightbox-main">
          <div class="new-posterlightbox-intro">
            <div class="new-posterlightbox-position" aria-label="Posição no ranking"></div>
            <img class="new-posterlightbox-logo" alt="" decoding="async">
            <div class="new-posterlightbox-info"></div>
            <div class="new-posterlightbox-tags" aria-label="Formato, classificação e gêneros"></div>
            <div class="new-posterlightbox-synopsis"></div>
            <div class="new-posterlightbox-meta"></div>
            <div class="new-posterlightbox-ranks"></div>
          </div>
          <nav class="new-posterlightbox-tabs" aria-label="Seções do anime">
            <button type="button" class="new-posterlightbox-tab is-active" data-new-tab="details" aria-selected="true">DETALHES</button>
          </nav>
        </div>
        <div class="new-posterlightbox-tab-panel" aria-live="polite"></div>`;
      lightbox.appendChild(newPosterStyleView);

      const newPosterBackgroundImg = newPosterStyleView.querySelector('.new-posterlightbox-background-img');
      const newPosterBlurImg = newPosterStyleView.querySelector('.new-posterlightbox-blur-img');
      const newPosterLogoImg = newPosterStyleView.querySelector('.new-posterlightbox-logo');
      const newPosterInfo = newPosterStyleView.querySelector('.new-posterlightbox-info');
      const newPosterPosition = newPosterStyleView.querySelector('.new-posterlightbox-position');
      const newPosterSynopsis = newPosterStyleView.querySelector('.new-posterlightbox-synopsis');
      const newPosterTags = newPosterStyleView.querySelector('.new-posterlightbox-tags');
      const newPosterMeta = newPosterStyleView.querySelector('.new-posterlightbox-meta');
      const newPosterRanks = newPosterStyleView.querySelector('.new-posterlightbox-ranks');
      const newPosterTabPanel = newPosterStyleView.querySelector('.new-posterlightbox-tab-panel');
      const newPosterTabs = Array.from(newPosterStyleView.querySelectorAll('.new-posterlightbox-tab'));
      const newPosterImageCache = new Map();
      let newPosterAssetToken = 0;
      let newPosterStyleActive = false;
      // A preferência sobrevive à troca de anime, ao fechamento do lightbox
      // e também a uma atualização da página.
      const NEW_POSTER_STYLE_PREFERENCE_KEY = 'myhtmlAlternativePosterLayout';
      let newPosterStyleWanted = (() => {
        try { return localStorage.getItem(NEW_POSTER_STYLE_PREFERENCE_KEY) === 'true'; }
        catch (_) { return false; }
      })();
      let newPosterActiveTab = 'details';
      let newPosterAssetPaths = null;
      // Guarda o resultado (true/false) de cada imagem já testada, para saber
      // de forma síncrona se o próximo anime tem os assets do layout alternativo.
      const newPosterImageResult = new Map();
      function newPosterAssetsKnownMissing(itemId) {
        const base = 'assets/images/myranks-images/new-posterlightbox';
        return newPosterImageResult.get(`${base}/background/${itemId}.webp`) === false
          || newPosterImageResult.get(`${base}/anime-logo/${itemId}.webp`) === false;
      }

      // ── Background sempre em 1920x1080 ──
      // Se a imagem for menor que 1920x1080, é redesenhada num canvas 1920x1080
      // (corte "cover", suavização de alta qualidade). Se já for grande o bastante,
      // ou se o canvas for bloqueado (ex.: file://), usa o arquivo original.
      const NEW_POSTER_BG_W = 1920;
      const NEW_POSTER_BG_H = 1080;
      const newPosterBgSrcCache = new Map();
      function getNewPosterBackgroundSrc(src) {
        if (newPosterBgSrcCache.has(src)) return newPosterBgSrcCache.get(src);
        const promise = new Promise(resolve => {
          const img = new Image();
          img.decoding = 'async';
          img.onload = () => {
            const w = img.naturalWidth, h = img.naturalHeight;
            if (!w || !h || (w >= NEW_POSTER_BG_W && h >= NEW_POSTER_BG_H)) return resolve(src);
            try {
              const scale = Math.max(NEW_POSTER_BG_W / w, NEW_POSTER_BG_H / h);
              const sw = NEW_POSTER_BG_W / scale;
              const sh = NEW_POSTER_BG_H / scale;
              const canvas = document.createElement('canvas');
              canvas.width = NEW_POSTER_BG_W;
              canvas.height = NEW_POSTER_BG_H;
              const ctx = canvas.getContext('2d');
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = 'high';
              ctx.drawImage(img, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, NEW_POSTER_BG_W, NEW_POSTER_BG_H);
              canvas.toBlob(
                blob => resolve(blob ? URL.createObjectURL(blob) : src),
                'image/webp', 0.95
              );
            } catch (_) {
              resolve(src);
            }
          };
          img.onerror = () => resolve(src);
          img.src = src;
        });
        newPosterBgSrcCache.set(src, promise);
        return promise;
      }

      // ── Logo "inteligente": todos os logos com o mesmo tamanho visual ──
      // Cada logo tem uma margem transparente diferente, então uns parecem
      // menores que outros. Aqui medimos a área realmente visível (pixels não
      // transparentes), cortamos a margem e deixamos o CSS (object-fit: contain
      // na caixa fixa do logo) encaixar o conteúdo no mesmo retângulo para todos.
      // Se o canvas for bloqueado (ex.: file://) ou não houver o que cortar,
      // usa o arquivo original.
      const NEW_POSTER_LOGO_BOX_W = 470; // mesmos valores do CSS (.new-posterlightbox-logo)
      const NEW_POSTER_LOGO_BOX_H = 112;
      const NEW_POSTER_LOGO_ALPHA_MIN = 24; // 0–255: ignora brilho/sombra quase invisível
      const newPosterLogoSrcCache = new Map();
      function getNewPosterLogoSrc(src) {
        if (newPosterLogoSrcCache.has(src)) return newPosterLogoSrcCache.get(src);
        const promise = new Promise(resolve => {
          const img = new Image();
          img.decoding = 'async';
          img.onload = () => {
            const w = img.naturalWidth, h = img.naturalHeight;
            if (!w || !h) return resolve(src);
            try {
              // Leitura de pixels em resolução reduzida (rápido), mapeada de volta depois.
              const probe = Math.min(1, 1024 / Math.max(w, h));
              const pw = Math.max(1, Math.round(w * probe));
              const ph = Math.max(1, Math.round(h * probe));
              const pc = document.createElement('canvas');
              pc.width = pw;
              pc.height = ph;
              const pctx = pc.getContext('2d', { willReadFrequently: true });
              pctx.drawImage(img, 0, 0, pw, ph);
              const data = pctx.getImageData(0, 0, pw, ph).data;
              let minX = pw, minY = ph, maxX = -1, maxY = -1;
              for (let y = 0; y < ph; y++) {
                for (let x = 0; x < pw; x++) {
                  if (data[(y * pw + x) * 4 + 3] > NEW_POSTER_LOGO_ALPHA_MIN) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                  }
                }
              }
              if (maxX < 0) return resolve(src); // imagem totalmente transparente
              // Folga pequena para não cortar o brilho do logo.
              const pad = Math.max(3, Math.round(Math.max(maxX - minX, maxY - minY) * 0.025));
              minX = Math.max(0, minX - pad);
              minY = Math.max(0, minY - pad);
              maxX = Math.min(pw - 1, maxX + pad);
              maxY = Math.min(ph - 1, maxY + pad);
              const sx = minX / probe, sy = minY / probe;
              const sw = Math.min(w - sx, (maxX - minX + 1) / probe);
              const sh = Math.min(h - sy, (maxY - minY + 1) / probe);
              // Já está justo (quase sem margem): nada a cortar.
              if (sw >= w * 0.98 && sh >= h * 0.98) return resolve(src);
              // Resolução de saída: 2x a caixa (nítido em telas de alta densidade),
              // sem passar da resolução original do recorte.
              const fit = Math.min(NEW_POSTER_LOGO_BOX_W / sw, NEW_POSTER_LOGO_BOX_H / sh);
              let ow = Math.round(sw * fit * 2);
              let oh = Math.round(sh * fit * 2);
              if (ow >= sw) { ow = Math.round(sw); oh = Math.round(sh); }
              const oc = document.createElement('canvas');
              oc.width = Math.max(1, ow);
              oc.height = Math.max(1, oh);
              const octx = oc.getContext('2d');
              octx.imageSmoothingEnabled = true;
              octx.imageSmoothingQuality = 'high';
              octx.drawImage(img, sx, sy, sw, sh, 0, 0, oc.width, oc.height);
              oc.toBlob(blob => resolve(blob ? URL.createObjectURL(blob) : src), 'image/png');
            } catch (_) {
              resolve(src);
            }
          };
          img.onerror = () => resolve(src);
          img.src = src;
        });
        newPosterLogoSrcCache.set(src, promise);
        return promise;
      }

      function loadNewPosterStyleImage(src) {
        const cleanSrc = String(src || '').trim();
        if (!cleanSrc) return Promise.resolve(false);
        if (newPosterImageCache.has(cleanSrc)) return newPosterImageCache.get(cleanSrc);
        const image = new Image();
        image.decoding = 'async';
        let settleImageLoad;
        const promise = new Promise(resolve => {
          settleImageLoad = resolve;
          image.onload = () => resolve(image.naturalWidth > 0 && image.naturalHeight > 0);
          image.onerror = () => resolve(false);
        });
        promise.then(ok => newPosterImageResult.set(cleanSrc, !!ok));
        newPosterImageCache.set(cleanSrc, promise);
        image.src = cleanSrc;
        if (image.complete) {
          queueMicrotask(() => settleImageLoad(image.naturalWidth > 0 && image.naturalHeight > 0));
        }
        return promise;
      }

      function setNewPosterStyleActive(active, preserveWanted = false) {
        newPosterStyleActive = !!active;
        if (!preserveWanted) {
          newPosterStyleWanted = newPosterStyleActive;
          try {
            localStorage.setItem(NEW_POSTER_STYLE_PREFERENCE_KEY, String(newPosterStyleWanted));
          } catch (_) {}
        }
        lightbox.classList.toggle('new-posterlightbox-active', newPosterStyleActive);
        newPosterStyleView.setAttribute('aria-hidden', newPosterStyleActive ? 'false' : 'true');
        newPosterStyleBtn.classList.remove('is-active');
        newPosterStyleBtn.setAttribute('aria-pressed', newPosterStyleActive ? 'true' : 'false');
        newPosterStyleBtn.dataset.tooltip = newPosterStyleActive ? 'Original Poster Layout  (A)' : 'Alternate Poster Layout  (A)';
        if (newPosterStyleActive) {
          renderNewPosterMeta();
          renderNewPosterTabContent(newPosterActiveTab);
        }
        requestAnimationFrame(() => alignPosterSoundPlayer());
      }

      function cloneForNewPosterPanel(source) {
        if (!source || (!source.children.length && !source.textContent.trim())) return null;
        const clone = source.cloneNode(true);
        clone.removeAttribute('id');
        clone.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
        clone.querySelectorAll('a').forEach(link => {
          link.setAttribute('target', '_blank');
          link.setAttribute('rel', 'noopener');
        });
        return clone;
      }

      // Modo largo do MyAnimeList: as linhas ficam em 2 colunas, divididas em
      // "seções" (cada título de bloco, como "MHA MOVIES", abre uma seção e fica
      // junto das linhas que vêm depois dele).
      function enableNewPosterMalWide(details, malCol, malRows) {
        details.classList.add('is-mal-wide');
        const rowsEl = malCol.querySelector('.rank-mal-rows');
        if (!rowsEl) return;
        // Título de bloco que ficou no fim de um grupo alinhado sobe um nível,
        // para abrir a seção seguinte em vez de ficar preso à anterior.
        rowsEl.querySelectorAll(':scope > .rank-mal-align-group').forEach(group => {
          const last = group.lastElementChild;
          if (last && last.classList.contains('rank-mal-row-break') && last.querySelector('.rank-mal-spacer')) {
            group.after(last);
          }
        });
        const sections = [];
        let current = null;
        Array.from(rowsEl.children).forEach(child => {
          const isHeader = child.classList.contains('rank-mal-row-break') && !!child.querySelector('.rank-mal-spacer');
          if (!current || isHeader) {
            current = document.createElement('div');
            current.className = 'rank-mal-col-section';
            sections.push(current);
          }
          current.appendChild(child);
        });
        rowsEl.replaceChildren(...sections);
        // Quase tudo numa seção só (ex.: só temporadas): deixa quebrar entre as colunas.
        const biggest = sections.reduce((max, section) => Math.max(max,
          section.querySelectorAll('.rank-mal-row:not(.rank-mal-realname-row)').length), 0);
        details.classList.toggle('is-mal-split-groups', biggest > malRows * 0.75);
      }

      function renderNewPosterTabContent(tab = newPosterActiveTab, scrollToPanel = false) {
        if (!newPosterTabPanel) return;
        newPosterActiveTab = tab;
        newPosterTabs.forEach(btn => {
          const active = btn.dataset.newTab === tab;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        newPosterTabPanel.replaceChildren();
        // Sem aba selecionada (estado inicial): painel vazio, nada abaixo.
        if (!tab) return;

        // "Detalhes": MyAnimeList na coluna da esquerda e True Characters
        // na da direita, lado a lado.
        const details = document.createElement('div');
        details.className = 'new-posterlightbox-details';

        // O SFX ganha uma caixa própria, no mesmo padrão visual do MAL e de
        // True Characters. O botão original é reaproveitado para preservar
        // o áudio, o progresso e os controles entre as trocas de layout.
        // Só cria a caixa quando o anime atual realmente possui um SFX.
        // A checagem usa o item ativo, não apenas a existência do botão global.
        const sfxPanel = soundBtn && itemHasPosterSound(currentItem)
          ? document.createElement('section')
          : null;
        if (sfxPanel) {
          sfxPanel.className = 'new-posterlightbox-sfx-panel';
          sfxPanel.setAttribute('aria-label', 'Sound Effect');
          const sfxLabel = document.createElement('div');
          sfxLabel.className = 'new-posterlightbox-sfx-label';
          sfxLabel.textContent = 'SOUND EFFECT';
          sfxPanel.appendChild(sfxLabel);
          sfxPanel.appendChild(soundBtn);
        }

        [
          ['mal', lightboxMal],
          ['characters', lightboxCharacters]
        ].forEach(([key, source]) => {
          const clone = cloneForNewPosterPanel(source);
          // Mesmo sem personagens cadastrados, a coluna pode existir para
          // exibir o painel SFX do anime.
          if (!clone && !(key === 'characters' && sfxPanel)) return;
          const col = document.createElement('div');
          col.className = `new-posterlightbox-details-col new-posterlightbox-details-col--${key}`;
          if (clone) col.appendChild(clone);
          // O painel SFX fica abaixo da caixa de True Characters.
          if (key === 'characters' && sfxPanel) col.appendChild(sfxPanel);
          details.appendChild(col);
        });
        // Colunas do "Detalhes". O MyAnimeList entra primeiro no layout normal
        // (1 coluna) e é medido: se ficar bem mais alto que a coluna da direita
        // (True Characters + SFX) — o que deixaria um vazio grande ali —, passa
        // para o modo largo (linhas em 2 colunas). Senão, fica como está, e a
        // coluna da direita acompanha a rolagem (sticky) quando cabe na tela.
        const malCol = details.querySelector('.new-posterlightbox-details-col--mal');
        const charsCol = details.querySelector('.new-posterlightbox-details-col--characters');

        if (details.children.length) {
          newPosterTabPanel.appendChild(details);
          if (malCol && details.isConnected) {
            const charsBox = charsCol ? charsCol.querySelector('.poster-lightbox-characters') : null;
            const threeCols = window.matchMedia('(min-width: 1680px)').matches;
            const malH = malCol.offsetHeight; // força o layout para medir
            const boxH = charsBox ? charsBox.offsetHeight : 0;
            const sfxPanel = charsCol ? charsCol.querySelector('.new-posterlightbox-sfx-panel') : null;
            const sfxPanelStyle = sfxPanel ? getComputedStyle(sfxPanel) : null;
            const sfxPanelSpace = sfxPanel
              ? sfxPanel.offsetHeight
                + (parseFloat(sfxPanelStyle.marginTop) || 0)
                + (parseFloat(sfxPanelStyle.marginBottom) || 0)
              : 0;
            // Com 2 colunas o painel SFX empilha abaixo de True Characters;
            // com 3 colunas ele ocupa sua própria coluna.
            const rightH = boxH + (!threeCols ? sfxPanelSpace : 0);
            const malRows = malCol.querySelectorAll('.rank-mal-row:not(.rank-mal-realname-row)').length;
            const malBox = malCol.querySelector('.rank-mal');
            let wide = false;

            // Mantém a mesma tolerância usada originalmente entre MAL e True
            // Characters: até 80px de diferença ou até 20% da maior caixa.
            const areBoxHeightsSimilar = (a, b) => {
              const tall = Math.max(a, b);
              const diff = Math.abs(a - b);
              return tall > 0 && diff > 0 && (diff <= 80 || diff / tall <= 0.2);
            };
            const matchBoxHeights = boxes => {
              const validBoxes = boxes.filter(Boolean);
              if (validBoxes.length < 2) return;
              const targetHeight = Math.max(...validBoxes.map(box => box.offsetHeight));
              validBoxes.forEach(box => {
                box.style.boxSizing = 'border-box';
                box.style.minHeight = targetHeight + 'px';
              });
            };

            if (malH > 0) {
              wide = malRows >= 8 && malH > Math.max(rightH + 160, window.innerHeight * 0.5);
              if (wide) {
                enableNewPosterMalWide(details, malCol, malRows);
              } else {
                // MAL e True Characters continuam se adaptando entre si quando
                // suas alturas são próximas, como já acontecia antes.
                if (malBox && charsBox) {
                  const malBoxH = malBox.offsetHeight;
                  const charsBoxH = charsBox.offsetHeight;
                  if (areBoxHeightsSimilar(malBoxH, charsBoxH)) {
                    matchBoxHeights([malBox, charsBox]);
                  }
                }
                const fits = rightH <= window.innerHeight - 48;
                details.classList.toggle('is-sticky-cols', !!charsBox && fits && malH > rightH + 40);
              }
            }

          }
        } else {
          const empty = document.createElement('div');
          empty.className = 'new-posterlightbox-empty';
          empty.textContent = 'Nenhuma informação adicional cadastrada.';
          newPosterTabPanel.appendChild(empty);
        }

        // As seções ficam abaixo da área principal do pôster. Ao escolher
        // uma aba, o próprio layout alternativo desce até o conteúdo.
        if (scrollToPanel) {
          requestAnimationFrame(() => {
            if (!newPosterStyleActive || !newPosterTabPanel.isConnected) return;
            const viewRect = newPosterStyleView.getBoundingClientRect();
            const panelRect = newPosterTabPanel.getBoundingClientRect();
            const nextTop = newPosterStyleView.scrollTop + panelRect.top - viewRect.top - 22;
            newPosterStyleView.scrollTo({
              top: Math.max(0, nextTop),
              behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
            });
          });
        }
      }

      // Studio / Year / Rewatch (.rank-meta) ficam acima das tags de ranking,
      // clonados do posterlightbox normal, com o mesmo CSS e o mesmo
      // comportamento de expandir/retrair.
      const newPosterMetaResizeObserver = typeof ResizeObserver === 'function'
        ? new ResizeObserver(entries => entries.forEach(entry => updateStudioSeparators(entry.target)))
        : null;

      function refreshNewPosterMeta() {
        if (!newPosterMeta) return;
        newPosterMeta.querySelectorAll('.rank-meta-studio-list').forEach(list => updateStudioSeparators(list));
      }

      function renderNewPosterMeta() {
        if (!newPosterMeta) return;
        newPosterMetaResizeObserver?.disconnect();
        newPosterMeta.replaceChildren();
        const clone = cloneForNewPosterPanel(lightboxMeta);
        if (!clone) return;
        clone.classList.remove('is-meta-expanded');
        // Quase todo o CSS do Studio/Year/Rewatch do normal está escrito como
        // ".poster-lightbox-panel .rank-meta": envolve o clone no mesmo
        // contêiner (neutralizado no CSS) pra herdar 100% desses estilos.
        const metaPanel = document.createElement('div');
        metaPanel.className = 'poster-lightbox-panel new-posterlightbox-meta-panel';
        metaPanel.appendChild(clone);
        newPosterMeta.appendChild(metaPanel);
        bindMetaExpand(clone, refreshNewPosterMeta);
        const lists = Array.from(clone.querySelectorAll('.rank-meta-studio-list'));
        lists.forEach(list => newPosterMetaResizeObserver?.observe(list));
        // Studio ou Rewatch grande demais pra 1/3 da largura: esse item passa a
        // ocupar a linha inteira e os outros dividem a linha que sobrar
        // (metade cada). Ex.: Studio grande → Studio | Year+Rewatch;
        // Rewatch grande → Studio+Year | Rewatch.
        const metaItems = Array.from(clone.children).filter(el => el.classList.contains('rank-meta-item'));
        const WIDE_ITEM_CLASSES = ['new-meta-item-wide', 'new-meta-item-span', 'new-meta-item-left', 'new-meta-item-below'];
        const measureNewPosterMeta = () => {
          if (!clone.isConnected) return;
          clone.classList.remove('new-meta-studio-wide');
          clone.style.removeProperty('grid-template-rows');
          metaItems.forEach(el => el.classList.remove(...WIDE_ITEM_CLASSES));
          lists.forEach(list => updateStudioSeparators(list));
          const wideItems = metaItems.filter(el => el.querySelector('.studio-row-truncated'));
          if (!wideItems.length) return;

          clone.classList.add('new-meta-studio-wide');
          let rows = 0;
          let pending = null;
          const closeRow = () => { rows++; };
          metaItems.forEach(el => {
            if (wideItems.includes(el)) {
              if (pending) { pending.classList.add('new-meta-item-span'); closeRow(); pending = null; }
              el.classList.add('new-meta-item-wide');
              if (rows > 0) el.classList.add('new-meta-item-below');
              closeRow();
            } else if (pending) {
              pending.classList.add('new-meta-item-left');
              if (rows > 0) el.classList.add('new-meta-item-below');
              closeRow();
              pending = null;
            } else {
              pending = el;
              if (rows > 0) el.classList.add('new-meta-item-below');
            }
          });
          if (pending) { pending.classList.add('new-meta-item-span'); closeRow(); }
          // Linhas explícitas: ao abrir um item (que sai do fluxo e cobre o
          // bloco inteiro), o bloco mantém a altura de todas as linhas.
          clone.style.gridTemplateRows = `repeat(${rows}, minmax(68px, auto))`;
          lists.forEach(list => updateStudioSeparators(list));
        };
        // Com o layout alternativo visível, mede já (antes de pintar), pra não
        // aparecer primeiro em 3 colunas e depois pular.
        if (newPosterStyleActive && newPosterMeta.offsetParent) measureNewPosterMeta();
        else requestAnimationFrame(measureNewPosterMeta);
      }

      // Notas do MAL e outros campos chegam depois (assíncrono) no meta
      // original: mantém a cópia do layout alternativo em dia.
      if (lightboxMeta && typeof MutationObserver === 'function') {
        let newPosterMetaSyncQueued = false;
        const queueNewPosterMetaSync = () => {
          if (newPosterMetaSyncQueued) return;
          newPosterMetaSyncQueued = true;
          requestAnimationFrame(() => {
            newPosterMetaSyncQueued = false;
            if (newPosterStyleActive) renderNewPosterMeta();
          });
        };
        new MutationObserver(queueNewPosterMetaSync)
          .observe(lightboxMeta, { childList: true, characterData: true, subtree: true });
        new MutationObserver(queueNewPosterMetaSync)
          .observe(lightboxMeta, { attributes: true, attributeFilter: ['class', 'style'] });
      }

      function syncNewPosterStyleContent() {
        if (!newPosterStyleView || !currentItem) return;
        if (newPosterInfo) newPosterInfo.innerHTML = lightboxInfo ? lightboxInfo.innerHTML : '';

        // Posição do anime (#01, #02... ou 01, 02... nas listas sem "#"), copiada
        // do número do posterlightbox normal. Sem posição (só o rótulo da
        // categoria), fica escondido.
        if (newPosterPosition) {
          const hasPosition = !!(lightboxHeroRank && lightboxHeroRank.textContent.trim()
            && !lightboxHeroRank.querySelector('.poster-lightbox-hero-rank-label'));
          newPosterPosition.innerHTML = hasPosition ? lightboxHeroRank.innerHTML : '';
          newPosterPosition.className = 'new-posterlightbox-position'
            + (hasPosition && lightboxHeroRank.classList.contains('rank-gold') ? ' rank-gold' : '')
            + (hasPosition && lightboxHeroRank.classList.contains('rank-silver') ? ' rank-silver' : '')
            + (hasPosition && lightboxHeroRank.classList.contains('rank-bronze') ? ' rank-bronze' : '');
        }

        // A sinopse é um campo opcional do info.js (rawAnimeData). Ela existe
        // somente na interface alternativa e aparece logo abaixo da linha de info.
        const synopsisEntry = Array.isArray(rawAnimeData)
          ? rawAnimeData.find(entry => entry && entry.id === currentItem.id)
          : null;
        const synopsisText = typeof synopsisEntry?.synopsis === 'string'
          ? synopsisEntry.synopsis.trim()
          : '';
        if (newPosterSynopsis) newPosterSynopsis.textContent = synopsisText;

        // Formato (TV/Filme/ONA/OVA), classificação indicativa e gêneros: campos
        // opcionais `format`, `age` e `genres` do mesmo objeto no info.js.
        if (newPosterTags) {
          newPosterTags.replaceChildren();
          const fmt = typeof synopsisEntry?.format === 'string' ? synopsisEntry.format.trim() : '';
          const age = synopsisEntry?.age != null ? String(synopsisEntry.age).trim().toUpperCase() : '';
          const genres = Array.isArray(synopsisEntry?.genres)
            ? synopsisEntry.genres.map(g => String(g || '').trim()).filter(Boolean)
            : [];
          if (age) {
            const badge = document.createElement('span');
            badge.className = 'new-posterlightbox-badge new-posterlightbox-badge--age';
            badge.dataset.age = age;
            badge.textContent = age;
            newPosterTags.appendChild(badge);
          }
          if (fmt) {
            const badge = document.createElement('span');
            badge.className = 'new-posterlightbox-badge new-posterlightbox-badge--format';
            badge.textContent = fmt;
            newPosterTags.appendChild(badge);
          }
          genres.forEach(g => {
            const chip = document.createElement('span');
            chip.className = 'new-posterlightbox-chip';
            chip.textContent = g;
            newPosterTags.appendChild(chip);
          });
        }

        if (newPosterRanks) {
          newPosterRanks.replaceChildren();
          const listClone = cloneForNewPosterPanel(lightboxList);
          if (listClone) {
            // Reaproveita o contêiner original e a classe .poster-lightbox-list.
            // Os estilos de cor/tamanho dependem desse contexto e do painel pai.
            const track = listClone.querySelector('.poster-lightbox-list-track');
            const primaryGroup = track && track.querySelector('.poster-lightbox-list-group:not([aria-hidden="true"])');
            if (track && primaryGroup) track.replaceWith(primaryGroup);

            const rankPanel = document.createElement('div');
            rankPanel.className = 'poster-lightbox-panel new-posterlightbox-rank-panel';
            rankPanel.appendChild(listClone);
            newPosterRanks.appendChild(rankPanel);
          }
        }
        renderNewPosterMeta();
        if (newPosterStyleActive) renderNewPosterTabContent(newPosterActiveTab);
      }

      // ── Assets do layout alternativo prontos de antemão ──
      // Carrega, processa (upscale do fundo / recorte do logo) e decodifica as
      // duas artes fora da tela. Quando o anime já está pronto, a troca/abertura
      // acontece no mesmo frame, sem esconder o conteúdo (sem "piscar").
      const newPosterReady = new Map();      // itemId -> { paths, bgSrc, logoSrc }
      const newPosterPreparing = new Map();  // itemId -> Promise
      const newPosterDecodedHold = new Map(); // mantém as imagens decodificadas vivas
      const NEW_POSTER_DECODED_HOLD_MAX = 8;
      function prepareNewPosterAssets(itemId) {
        if (!itemId) return Promise.resolve(null);
        if (newPosterReady.has(itemId)) return Promise.resolve(newPosterReady.get(itemId));
        if (newPosterPreparing.has(itemId)) return newPosterPreparing.get(itemId);
        const base = 'assets/images/myranks-images/new-posterlightbox';
        const paths = {
          background: `${base}/background/${itemId}.webp`,
          logo: `${base}/anime-logo/${itemId}.webp`
        };
        const decodeSrc = src => {
          const im = new Image();
          im.decoding = 'async';
          im.src = src;
          return (im.decode ? im.decode().catch(() => {}) : Promise.resolve()).then(() => im);
        };
        const promise = Promise.all([
          loadNewPosterStyleImage(paths.background),
          loadNewPosterStyleImage(paths.logo)
        ]).then(([backgroundLoaded, logoLoaded]) => {
          if (!backgroundLoaded || !logoLoaded) return null;
          return Promise.all([
            getNewPosterBackgroundSrc(paths.background),
            getNewPosterLogoSrc(paths.logo)
          ]).then(([bgSrc, logoSrc]) => Promise.all([decodeSrc(bgSrc), decodeSrc(logoSrc)]).then(imgs => {
            const ready = { paths, bgSrc, logoSrc };
            newPosterReady.set(itemId, ready);
            newPosterDecodedHold.delete(itemId);
            newPosterDecodedHold.set(itemId, imgs);
            while (newPosterDecodedHold.size > NEW_POSTER_DECODED_HOLD_MAX) {
              newPosterDecodedHold.delete(newPosterDecodedHold.keys().next().value);
            }
            return ready;
          }));
        }).catch(() => null);
        newPosterPreparing.set(itemId, promise);
        promise.then(() => newPosterPreparing.delete(itemId));
        return promise;
      }

      const scheduleIdle = fn => (typeof requestIdleCallback === 'function'
        ? requestIdleCallback(fn, { timeout: 600 })
        : setTimeout(fn, 60));

      function prewarmNewPosterAssets(ids) {
        if (!newPosterStyleWanted || !window.matchMedia('(min-width: 761px)').matches) return;
        ids.forEach(id => {
          const cleanId = id ? String(id).trim() : '';
          if (!cleanId || newPosterReady.has(cleanId) || newPosterPreparing.has(cleanId)) return;
          if (newPosterAssetsKnownMissing(cleanId)) return;
          scheduleIdle(() => prepareNewPosterAssets(cleanId));
        });
      }

      // Passar o mouse num card já prepara o layout alternativo dele.
      document.addEventListener('pointerover', event => {
        if (event.pointerType === 'touch') return;
        const card = event.target.closest && event.target.closest('.anime-item');
        if (card && card.id) prewarmNewPosterAssets([card.id]);
      }, { passive: true });

      // Com o lightbox aberto, prepara o anterior e o próximo da navegação.
      function prewarmNewPosterNeighbors(item) {
        scheduleIdle(() => {
          try {
            const items = typeof getVisibleItems === 'function' ? getVisibleItems() : [];
            const idx = items.indexOf(item);
            if (idx === -1 || !items.length) return;
            const n = items.length;
            prewarmNewPosterAssets([items[(idx + 1) % n], items[(idx - 1 + n) % n]]
              .filter(Boolean).map(el => el.id));
          } catch (_) {}
        });
      }

      function updateNewPosterStyleAvailability(item) {
        const token = ++newPosterAssetToken;
        const itemId = item && item.id ? String(item.id).trim() : '';
        const isDesktop = window.matchMedia('(min-width: 761px)').matches;
        const finishSwitch = () => newPosterStyleView.classList.remove('is-switching');
        const hideStyleBtn = () => {
          newPosterStyleBtn.classList.remove('visible');
          newPosterStyleBtn.setAttribute('aria-hidden', 'true');
          newPosterStyleBtn.tabIndex = -1;
        };
        // Durante a troca de um alternativo para outro, o botão não pisca.
        if (!newPosterStyleView.classList.contains('is-switching')) hideStyleBtn();

        if (isDesktop && itemId) prewarmNewPosterNeighbors(item);

        const applyReadyAssets = ready => {
          newPosterAssetPaths = ready.paths;
          if (newPosterBackgroundImg.getAttribute('src') !== ready.bgSrc) newPosterBackgroundImg.src = ready.bgSrc;
          if (newPosterBlurImg.getAttribute('src') !== ready.bgSrc) newPosterBlurImg.src = ready.bgSrc;
          if (newPosterLogoImg.getAttribute('src') !== ready.logoSrc) newPosterLogoImg.src = ready.logoSrc;
          newPosterLogoImg.alt = item.querySelector('.title-anime')?.textContent || itemId;
        };
        const revealReady = () => {
          newPosterStyleBtn.classList.add('visible');
          newPosterStyleBtn.setAttribute('aria-hidden', 'false');
          newPosterStyleBtn.tabIndex = 0;
          setNewPosterStyleActive(newPosterStyleWanted, true);
          lightbox.classList.remove('new-posterlightbox-pending');
          syncNewPosterStyleContent();
          finishSwitch();
          restoreNewPosterStyleScroll();
          schedulePositionJpNameBtn();
        };

        // Caminho rápido: artes já processadas e decodificadas. Tudo acontece
        // neste mesmo frame, então nem o estado "escondido" chega a ser pintado.
        const readyNow = isDesktop && itemId ? newPosterReady.get(itemId) : null;
        if (readyNow) {
          applyReadyAssets(readyNow);
          if (newPosterBackgroundImg.complete && newPosterLogoImg.complete) {
            lightbox.classList.remove('new-posterlightbox-pending');
            revealReady();
            return;
          }
        }

        // Se a preferência é o layout alternativo, esconde o normal já aqui, antes
        // dos assets carregarem — evita ver o layout normal piscando enquanto espera
        // decodificar (fica a tela escura do lightbox até o alternativo estar pronto).
        lightbox.classList.toggle('new-posterlightbox-pending', !!(newPosterStyleWanted && isDesktop && itemId));

        if (!isDesktop || !itemId) {
          pendingNewPosterScrollRestore = null;
          newPosterAssetPaths = null;
          finishSwitch();
          hideStyleBtn();
          lightbox.classList.remove('new-posterlightbox-pending');
          // Não apaga a preferência: outro anime pode ter os assets do layout.
          setNewPosterStyleActive(false, true);
          return;
        }

        prepareNewPosterAssets(itemId).then(ready => {
          if (token !== newPosterAssetToken) return;
          if (currentItem !== item) { finishSwitch(); return; }
          if (!ready) {
            pendingNewPosterScrollRestore = null;
            newPosterAssetPaths = null;
            finishSwitch();
            hideStyleBtn();
            lightbox.classList.remove('new-posterlightbox-pending');
            // Mantém a escolha guardada para o próximo anime compatível.
            setNewPosterStyleActive(false, true);
            schedulePositionJpNameBtn();
            return;
          }
          applyReadyAssets(ready);
          // Espera as imagens serem decodificadas antes de mostrar o layout,
          // evitando ver o fundo/logo do anime anterior por um instante.
          const decodeImg = el => (el && el.decode ? el.decode().catch(() => {}) : Promise.resolve());
          Promise.all([decodeImg(newPosterBackgroundImg), decodeImg(newPosterLogoImg)]).then(() => {
            if (token !== newPosterAssetToken) return;
            if (currentItem !== item) { finishSwitch(); return; }
            const wasSwitching = newPosterStyleView.classList.contains('is-switching');
            revealReady();
            // Só quando precisou esperar: entra com um fade curto em vez de
            // aparecer de uma vez. Abrindo: surge sobre o fundo borrado do
            // lightbox. Trocando de anime: o conteúdo novo surge sobre o escuro.
            if (newPosterStyleActive) {
              const host = wasSwitching ? newPosterStyleView : lightbox;
              const cls = wasSwitching ? 'is-revealing' : 'new-posterlightbox-revealing';
              host.classList.remove(cls);
              void host.offsetWidth;
              host.classList.add(cls);
              setTimeout(() => host.classList.remove(cls), 260);
            }
          });
        });
      }

      // ── Parallax do background (layout alternativo, desktop) ──
      // O fundo acompanha o mouse com um movimento suave (lerp). Para ajustar
      // a intensidade, mude PARALLAX_MAX_PX (deslocamento máximo, em px) e
      // PARALLAX_EASE (0.04 = lento/suave, 0.2 = rápido). Para desligar, use 0.
      const PARALLAX_MAX_PX = 22;
      const PARALLAX_EASE = 0.07;
      (function initNewPosterParallax() {
        const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduce || !PARALLAX_MAX_PX) return;
        let tx = 0, ty = 0, cx = 0, cy = 0, raf = 0;
        const apply = () => {
          cx += (tx - cx) * PARALLAX_EASE;
          cy += (ty - cy) * PARALLAX_EASE;
          newPosterStyleView.style.setProperty('--parallax-x', cx.toFixed(2) + 'px');
          newPosterStyleView.style.setProperty('--parallax-y', cy.toFixed(2) + 'px');
          if (Math.abs(tx - cx) > 0.05 || Math.abs(ty - cy) > 0.05) raf = requestAnimationFrame(apply);
          else raf = 0;
        };
        const kick = () => { if (!raf) raf = requestAnimationFrame(apply); };
        lightbox.addEventListener('mousemove', e => {
          if (!newPosterStyleActive) return;
          const nx = (e.clientX / window.innerWidth - 0.5) * 2;   // -1 .. 1
          const ny = (e.clientY / window.innerHeight - 0.5) * 2;  // -1 .. 1
          tx = -nx * PARALLAX_MAX_PX;
          ty = -ny * PARALLAX_MAX_PX;
          kick();
        }, { passive: true });
        // Ao sair da janela, volta suavemente ao centro.
        lightbox.addEventListener('mouseleave', () => { tx = 0; ty = 0; kick(); });
      })();

      // ── Animação ao trocar entre o layout original e o alternativo ──
      // 1) o layout atual faz fade-out (classe layout-switch-out);
      // 2) troca o layout;
      // 3) o novo layout entra com fade-in (classe layout-switch-in).
      // Ajuste as durações aqui E no CSS (--layout-switch-out / --layout-switch-in).
      const LAYOUT_SWITCH_OUT_MS = 160;
      const LAYOUT_SWITCH_IN_MS = 380;
      let layoutSwitchBusy = false;
      let layoutSwitchTimers = [];
      function animateLayoutSwitch(activate) {
        const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduce) { setNewPosterStyleActive(activate); return; }
        layoutSwitchTimers.forEach(clearTimeout);
        layoutSwitchTimers = [];
        layoutSwitchBusy = true;
        lightbox.classList.remove('layout-switch-in');
        lightbox.classList.add('layout-switch-out');
        layoutSwitchTimers.push(setTimeout(() => {
          setNewPosterStyleActive(activate);
          lightbox.classList.remove('layout-switch-out');
          void lightbox.offsetWidth; // reinicia a animação de entrada
          lightbox.classList.add('layout-switch-in');
          layoutSwitchTimers.push(setTimeout(() => {
            lightbox.classList.remove('layout-switch-in');
            layoutSwitchBusy = false;
          }, LAYOUT_SWITCH_IN_MS + 40));
        }, LAYOUT_SWITCH_OUT_MS));
      }

      newPosterStyleBtn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        if (altSuppressClick) { altSuppressClick = false; return; }
        if (!newPosterAssetPaths || !newPosterStyleBtn.classList.contains('visible')) return;
        if (layoutSwitchBusy) return;
        const activate = !newPosterStyleActive;
        if (!activate) setAlternativeOnlyNavigationMode(false, true);
        if (activate) newPosterStyleView.scrollTop = 0;

        // Ao alternar o visual, encerra o SFX atual com fade-out curto.
        const activeAudio = soundForItem(currentItem);
        if (activeAudio && !activeAudio.paused && !activeAudio.ended) {
          fadeOutAudio(activeAudio, 650);
        }
        animateLayoutSwitch(activate);
      });

      // Atalho "A": alterna entre o layout original e o alternativo (mesma
      // ação do botão). Só age com o lightbox aberto e com o botão disponível
      // (desktop, anime com background + logo carregados).
      // Toque curto = alterna o layout. Fora do modo exclusivo, SEGURAR
      // (tecla A ou botão do mouse) exibe a barra e ativa a navegação exclusiva.
      // Depois de entrar no modo exclusivo, segurar fica desativado: um clique
      // curto no botão/tecla A apenas sai do modo, sem barra de progresso.
      const ALT_HOLD_MS = 450;
      newPosterStyleBtn.style.setProperty('--alt-hold-ms', ALT_HOLD_MS + 'ms');
      let altOnlyNavHeld = false;
      let altHoldTimer = 0;
      let altHoldSource = '';
      let altNavBusy = false;
      let altNavQueued = 0;
      let altSuppressClick = false;
      // Modo "só alternativos" que continua depois de soltar, tanto quando
      // o usuário segura no pôster normal quanto quando já está no alternativo.
      // Termina ao voltar pro layout original ou fechar; sobrevive a um reload.
      let altOnlyNavSticky = false;

      // Aviso visual discreto ao entrar/sair do modo exclusivo. Fica no body
      // para continuar visível acima do lightbox e não alterar o layout das colunas.
      if (!document.getElementById('alternativeOnlyModeNoticeStyle')) {
        const noticeStyle = document.createElement('style');
        noticeStyle.id = 'alternativeOnlyModeNoticeStyle';
        noticeStyle.textContent = `
          .alternative-only-mode-notice {
            position: fixed;
            top: 24px;
            left: 50%;
            z-index: 2147483000;
            width: max-content;
            max-width: min(360px, calc(100vw - 32px));
            padding: 10px 16px;
            border: none;
            border-radius: 999px;
            background: rgba(255,255,255,0.09);
            backdrop-filter: blur(12px);
            -webkit-backdrop-filter: blur(12px);
            box-shadow: 0 7px 18px rgba(0,0,0,0.22);
            color: rgba(255,255,255,0.72);
            font-family: inherit;
            font-size: 12px;
            font-weight: 800;
            line-height: 1;
            letter-spacing: 0.07em;
            text-align: center;
            white-space: nowrap;
            text-transform: uppercase;
            opacity: 0;
            visibility: hidden;
            pointer-events: none;
            transform: translate(-50%, -3px) scale(0.98);
            transition: opacity 0.14s ease, transform 0.14s ease, visibility 0.14s ease;
          }
          .alternative-only-mode-notice.is-visible {
            opacity: 1;
            visibility: visible;
            transform: translate(-50%, 0) scale(1);
          }
          @media (max-width: 760px) {
            .alternative-only-mode-notice { top: 14px; }
          }
          @media (prefers-reduced-motion: reduce) {
            .alternative-only-mode-notice { transition: none; }
          }
        `;
        document.head.appendChild(noticeStyle);
      }
      let altOnlyModeNoticeTimer = 0;
      let altOnlyModeNotice = null;
      function showAlternativeOnlyModeNotice(enabled) {
        if (!document.body) return;
        if (!altOnlyModeNotice) {
          altOnlyModeNotice = document.createElement('div');
          altOnlyModeNotice.id = 'alternativeOnlyModeNotice';
          altOnlyModeNotice.className = 'alternative-only-mode-notice';
          altOnlyModeNotice.setAttribute('role', 'status');
          altOnlyModeNotice.setAttribute('aria-live', 'polite');
          document.body.appendChild(altOnlyModeNotice);
        }
        // O mesmo texto é usado ao entrar e sair; a animação sinaliza a mudança.
        altOnlyModeNotice.textContent = 'alternative poster layout only';
        altOnlyModeNotice.classList.remove('is-visible');
        // Reinicia a transição mesmo quando o aviso anterior ainda está na tela.
        void altOnlyModeNotice.offsetWidth;
        altOnlyModeNotice.classList.add('is-visible');
        clearTimeout(altOnlyModeNoticeTimer);
        altOnlyModeNoticeTimer = setTimeout(() => {
          altOnlyModeNotice?.classList.remove('is-visible');
        }, 1900);
      }

      function setAlternativeOnlyNavigationMode(enabled, notify = false) {
        const next = !!enabled;
        const changed = next !== altOnlyNavSticky;
        altOnlyNavSticky = next;
        if (next) {
          // O modo só alternativos sempre pressupõe o layout alternativo ativo.
          newPosterStyleWanted = true;
          try { localStorage.setItem(NEW_POSTER_STYLE_PREFERENCE_KEY, 'true'); } catch (_) {}
        }
        // Mostra o aviso somente ao entrar no modo; sair acontece silenciosamente.
        if (changed && next && notify) showAlternativeOnlyModeNotice(true);
        return changed;
      }

      // A restauração após F5 não exibe notificação: o aviso é reservado
      // às mudanças feitas pelo usuário durante a navegação.
      window.__setAlternativeOnlyNavigationMode = function(enabled) {
        setAlternativeOnlyNavigationMode(enabled, false);
      };

      // Barra de carregando: elemento próprio dentro do botão, animado por JS
      // (não depende de ::before nem de regras de animation do CSS).
      const altHoldFill = document.createElement('span');
      altHoldFill.setAttribute('aria-hidden', 'true');
      altHoldFill.style.cssText = 'position:absolute;top:0;right:0;bottom:0;left:0;z-index:0;'
        + 'background:rgba(255,255,255,0.34);transform-origin:left center;'
        + 'transform:scaleX(0);opacity:0;pointer-events:none;';
      newPosterStyleBtn.insertBefore(altHoldFill, newPosterStyleBtn.firstChild);
      let altHoldFillAnim = null;
      // Evita mostrar a barra em cliques/toques rápidos. O feedback visual só
      // começa depois de 120 ms pressionado; a ativação continua aos 450 ms.
      const ALT_HOLD_FEEDBACK_DELAY_MS = 120;
      let altHoldFeedbackTimer = 0;

      function startAltHoldFill(duration = ALT_HOLD_MS) {
        if (altHoldFillAnim) altHoldFillAnim.cancel();
        altHoldFill.style.opacity = '1';
        altHoldFillAnim = altHoldFill.animate(
          [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
          { duration: Math.max(1, duration), easing: 'linear', fill: 'forwards' }
        );
      }
      function stopAltHoldFill() {
        if (altHoldFillAnim) { altHoldFillAnim.cancel(); altHoldFillAnim = null; }
        altHoldFill.style.opacity = '0';
      }

      function startAltHold(source) {
        // Quando o modo exclusivo já está ativo, não existe uma segunda
        // ação de segurar: o botão/atalho vira apenas um toggle para sair.
        // No teclado, 'key-plain' faz o keyup executar o clique normal.
        if (altOnlyNavSticky) {
          if (source === 'key') altHoldSource = 'key-plain';
          return;
        }
        if (altHoldTimer || altOnlyNavHeld) return;
        altHoldSource = source;

        // Só depois desse intervalo o usuário está realmente segurando:
        // antes disso um clique rápido não exibe nem a barra nem o destaque.
        altHoldFeedbackTimer = setTimeout(() => {
          altHoldFeedbackTimer = 0;
          if (!altHoldSource) return;
          newPosterStyleBtn.classList.add('is-holding');
          startAltHoldFill(ALT_HOLD_MS - ALT_HOLD_FEEDBACK_DELAY_MS);
        }, ALT_HOLD_FEEDBACK_DELAY_MS);

        altHoldTimer = setTimeout(() => {
          altHoldTimer = 0;
          altOnlyNavHeld = true;
          newPosterStyleBtn.classList.add('is-hold-nav');
        }, ALT_HOLD_MS);
      }

      // Retorna true se foi um toque curto (não chegou a virar "segurar").
      function endAltHold() {
        const shortPress = !!altHoldTimer;
        clearTimeout(altHoldTimer);
        clearTimeout(altHoldFeedbackTimer);
        altHoldTimer = 0;
        altHoldFeedbackTimer = 0;
        altOnlyNavHeld = false;
        altNavQueued = 0;
        altHoldSource = '';
        newPosterStyleBtn.classList.remove('is-hold-nav', 'is-holding');
        stopAltHoldFill();
        return shortPress;
      }

      // Vai para o próximo anime (na direção do passo) que tenha os assets do
      // layout alternativo. Testa um por um, pulando os que não têm.
      async function navigateAlternativeOnly(step) {
        if (altNavBusy) { altNavQueued = step; return; }
        const items = getVisibleItems();
        const active = pendingItem || currentItem;
        if (!items.length || !active) return;
        const idx = items.indexOf(active);
        if (idx === -1) return;
        const n = items.length;
        altNavBusy = true;
        try {
          for (let i = 1; i < n; i++) {
            const cand = items[(((idx + step * i) % n) + n) % n];
            const id = cand && cand.id ? String(cand.id).trim() : '';
            if (!id || newPosterAssetsKnownMissing(id)) continue;
            if (!newPosterReady.has(id)) {
              const ready = await prepareNewPosterAssets(id);
              if (!ready) continue;
            }
            if (!lightbox.classList.contains('open')) break;
            if ((pendingItem || currentItem) !== active) break;
            swapItem(cand);
            break;
          }
        } finally {
          altNavBusy = false;
        }
        if (altNavQueued) {
          const queued = altNavQueued;
          altNavQueued = 0;
          if (altOnlyNavHeld || altOnlyNavSticky) navigate(queued);
        }
      }

      // Ao soltar depois de segurar: mantém/ativa o layout alternativo e deixa
      // a navegação exclusiva persistente. Se o layout já estiver ativo, não
      // alterna de volta; apenas grava o modo para continuar após F5.
      // Se os assets ainda estiverem carregando, a preferência fica marcada e
      // o layout abre assim que o anime estiver pronto.
      function enterAlternativeAfterHold() {
        setAlternativeOnlyNavigationMode(true, true);

        if (newPosterStyleActive) {
          // Grava imediatamente o estado do lightbox, além dos listeners de reload.
          if (typeof saveLightboxStateNow === 'function') saveLightboxStateNow();
          return;
        }
        if (newPosterAssetPaths && newPosterStyleBtn.classList.contains('visible')) {
          newPosterStyleBtn.click();
          if (typeof saveLightboxStateNow === 'function') saveLightboxStateNow();
        }
      }

      document.addEventListener('keydown', function(e) {
        if (e.key !== 'a' && e.key !== 'A') return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (!lightbox.classList.contains('open')) return;
        const t = e.target;
        const tag = (t && t.tagName) || '';
        if (t && (t.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')) return;
        if (!newPosterAssetPaths || !newPosterStyleBtn.classList.contains('visible')) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        // O mesmo comportamento de segurar vale nos dois layouts:
        // toque curto alterna; segurar ativa "só alternativos".
        startAltHold('key');
      }, true);

      document.addEventListener('keyup', function(e) {
        if (e.key !== 'a' && e.key !== 'A') return;
        if (altHoldSource === 'key-plain') {
          altHoldSource = '';
          if (lightbox.classList.contains('open')) { e.preventDefault(); newPosterStyleBtn.click(); }
          return;
        }
        if (altHoldSource !== 'key') return;
        const shortPress = endAltHold();
        if (!lightbox.classList.contains('open')) return;
        e.preventDefault();
        if (shortPress) newPosterStyleBtn.click();
        else enterAlternativeAfterHold();
      }, true);

      newPosterStyleBtn.addEventListener('pointerdown', event => {
        if (event.pointerType === 'touch' || event.button !== 0) return;
        // A barra de carregamento também aparece ao segurar o botão já no alternativo.
        startAltHold('pointer');
      });
      document.addEventListener('pointerup', () => {
        if (altHoldSource !== 'pointer') return;
        const shortPress = endAltHold();
        if (!shortPress) {
          if (lightbox.classList.contains('open')) enterAlternativeAfterHold();
          // Segurou: o clique que o navegador dispara ao soltar não alterna o layout.
          altSuppressClick = true;
          setTimeout(() => { altSuppressClick = false; }, 60);
        }
      }, true);
      document.addEventListener('pointercancel', () => { if (altHoldSource === 'pointer') endAltHold(); }, true);
      window.addEventListener('blur', () => { if (altHoldSource) endAltHold(); });

      newPosterTabs.forEach(btn => btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        renderNewPosterTabContent(btn.dataset.newTab || 'details', true);
      }));

      newPosterRanks.addEventListener('click', event => {
        const tag = event.target.closest('.list-tag');
        if (!tag) return;
        event.preventDefault();
        event.stopPropagation();
        const targetId = tag.getAttribute('data-target-id');
        const targetMode = tag.getAttribute('data-mode');
        if (!targetId || !targetMode) return;
        closeLightbox(true);
        if (targetMode === 'favEpisodes') {
          navigateToFavoriteEpisodeById(targetId);
          return;
        }
        navigateToAnimeInCategory(targetId, targetMode);
      });

      newPosterTabPanel.addEventListener('click', event => {
        const characterLabel = event.target.closest('.poster-lightbox-characters-label');
        if (characterLabel) {
          event.preventDefault();
          event.stopPropagation();
          closeLightbox(true);
          currentCategory = 'trueCharacters';
          render();
          window.scrollTo({ top: 0, behavior: 'instant' });
          return;
        }
        const characterLink = event.target.closest('.poster-lightbox-character-link');
        if (characterLink) {
          event.preventDefault();
          event.stopPropagation();
          const characterId = characterLink.dataset.characterId;
          closeLightbox(true);
          if (characterId) navigateToAnimeInCategory(characterId, 'trueCharacters');
          return;
        }
        if (event.target.closest('.rank-mal-toggle-all, .rank-mal-season--toggleable, .watch-now-toggle, .rank-mal-label')) {
          handleWatchNowAreaClick(event);
          return;
        }
        const relatedLink = event.target.closest('.info-related-link');
        if (relatedLink) {
          event.preventDefault();
          event.stopPropagation();
          openSearchFromLightbox(relatedLink.dataset.relatedTitle || '');
        }
      });

      function updateLightboxScrollIndicator() {
        if (!lightboxScrollIndicator || !lightboxFigure) return;
        if (!window.matchMedia('(max-width: 760px)').matches || !lightbox.classList.contains('open') || lightbox.classList.contains('simple-mode')) {
          lightboxScrollIndicator.classList.remove('visible', 'at-bottom');
          return;
        }

        const remaining = lightboxFigure.scrollHeight - lightboxFigure.clientHeight - lightboxFigure.scrollTop;
        const hasMoreBelow = lightboxFigure.scrollHeight > lightboxFigure.clientHeight + 8;
        if (!hasMoreBelow) {
          lightboxScrollIndicator.classList.remove('visible', 'at-bottom');
          return;
        }

        lightboxScrollIndicator.classList.add('visible');
        lightboxScrollIndicator.classList.toggle('at-bottom', remaining <= 14);
      }

      if (lightboxFigure) {
        lightboxFigure.addEventListener('scroll', updateLightboxScrollIndicator, { passive: true });
      }
      window.addEventListener('resize', updateLightboxScrollIndicator, { passive: true });

      // ── Zoom da imagem no mobile: toca no pôster pequeno e ele aparece
      // ampliado, centralizado, por cima de tudo. Só liga no mobile
      // (ver check da media query dentro do listener de click). ──
      const lightboxImageWrap = lightbox.querySelector('.poster-lightbox-image-wrap');
      const lightboxZoom = document.getElementById('posterLightboxZoom');
      const lightboxZoomImg = document.getElementById('posterLightboxZoomImg');
      const MOBILE_QUERY = '(max-width: 760px)';

      // O destaque ganha uma moldura em volta da imagem, pra faixa do Next Season
      // Map ficar presa no rodapé dela (como no pôster pequeno do lightbox).
      let lightboxZoomAnnounce = null;
      if (lightboxZoom && lightboxZoomImg && lightboxZoomImg.parentNode === lightboxZoom) {
        const zoomFrame = document.createElement('div');
        zoomFrame.className = 'poster-lightbox-zoom-frame';
        lightboxZoom.insertBefore(zoomFrame, lightboxZoomImg);
        zoomFrame.appendChild(lightboxZoomImg);
        lightboxZoomAnnounce = document.createElement('div');
        lightboxZoomAnnounce.className = 'poster-lightbox-zoom-announce';
        lightboxZoomAnnounce.setAttribute('aria-hidden', 'true');
        zoomFrame.appendChild(lightboxZoomAnnounce);
      }

      function closeImageZoom() {
        if (!lightboxZoom) return;
        lightboxZoom.classList.remove('open');
        lightboxZoom.setAttribute('aria-hidden', 'true');
      }

      // Reutilizado pelos cards de True Characters: no mobile, tocar
      // somente na imagem mostra a mesma ampliação fullscreen do
      // pôster dentro do posterlightbox.
      window.__openPosterImageZoom = function(src, alt = '', isTrueCharacter = false, announceHtml = '') {
        if (!window.matchMedia(MOBILE_QUERY).matches || !lightboxZoom || !lightboxZoomImg || !src) return;
        lightboxZoomImg.src = src;
        lightboxZoomImg.alt = alt;
        // Next Season Map (só no zoom do pôster; True Characters não tem).
        if (lightboxZoomAnnounce) lightboxZoomAnnounce.innerHTML = isTrueCharacter ? '' : (announceHtml || '');
        lightboxZoom.classList.toggle('true-character-zoom', isTrueCharacter);
        lightboxZoom.classList.add('open');
        lightboxZoom.setAttribute('aria-hidden', 'false');
      };

      if (lightboxImageWrap && lightboxZoom && lightboxZoomImg) {
        lightboxImageWrap.addEventListener('click', function(e) {
          if (!window.matchMedia(MOBILE_QUERY).matches) return;
          if (!lightboxImg.src) return;
          e.preventDefault();
          e.stopPropagation();
          window.__openPosterImageZoom(lightboxImg.src, lightboxImg.alt, false, lightboxAnnounce ? lightboxAnnounce.innerHTML : '');
        });

        lightboxZoom.addEventListener('click', function(e) {
          e.stopPropagation();
          closeImageZoom();
        });
      }

      // ── Mobile e desktop: botão para esconder/mostrar o pôster. Com o pôster escondido,
      // título e informações ocupam a largura toda (à esquerda) e o banner
      // aparece inteiro. A escolha fica salva e vale para todos os animes. ──
      (function initPosterHideToggle() {
        const HIDE_KEY = 'posterLightboxHidePoster';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'poster-lightbox-hide-poster';
        // Ícones no estilo dos demais (traço arredondado, 24x24): "imagem" com o
        // pôster visível e "imagem riscada" com ele escondido.
        btn.innerHTML =
          '<svg class="icon-hide" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="9" cy="9" r="1.8"/><path d="M21 15.5l-3.6-3.6a2 2 0 0 0-2.8 0L6 20.5"/></svg>' +
          '<svg class="icon-show" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.6 3.6A2 2 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.05-.22 1.4-.6"/><path d="M21 15V5a2 2 0 0 0-2-2H9"/><path d="M10.4 10.4a2 2 0 1 1-2.8-2.8"/><path d="M13.5 13.5L6 21"/><path d="M18 12l3 3"/><path d="M2 2l20 20"/></svg>';
        lightbox.appendChild(btn);

        // O botão (e o efeito de esconder o pôster) só existem quando o anime
        // tem banner. Sem banner o pôster fica sempre visível e o botão some.
        // A escolha do usuário (userHidden) continua salva e volta a valer
        // no próximo anime que tiver banner.
        let userHidden = false;
        let bannerGoneTimer = 0;
        function applyPosterHidden(hasBanner) {
          lightbox.classList.toggle('poster-hidden', userHidden && hasBanner);
          btn.style.display = hasBanner ? '' : 'none';
        }
        function syncPosterHidden() {
          const hasBanner = lightbox.classList.contains('has-banner');
          clearTimeout(bannerGoneTimer);
          if (hasBanner) { applyPosterHidden(true); return; }
          // Ao navegar, o banner pode desaparecer enquanto a nova imagem é
          // resolvida. Só saímos do poster-hidden quando sabemos que não há
          // banner; isso evita uma troca seca de layout em banners mais lentos.
          const settleMissingBanner = () => {
            if (lightbox.classList.contains('has-banner')) {
              applyPosterHidden(true);
              return;
            }
            if (bannerPending && lightbox.classList.contains('open')) {
              bannerGoneTimer = setTimeout(settleMissingBanner, 80);
              return;
            }
            if (userHidden && lightbox.classList.contains('open')
                && lightbox.classList.contains('poster-hidden')) {
              animatePosterHiddenFallback();
            } else {
              applyPosterHidden(false);
            }
          };
          bannerGoneTimer = setTimeout(settleMissingBanner, 160);
        }
        new MutationObserver(syncPosterHidden).observe(lightbox, { attributes: true, attributeFilter: ['class'] });

        function setHidden(hidden, save) {
          userHidden = !!hidden;
          syncPosterHidden();
          btn.setAttribute('aria-pressed', hidden ? 'true' : 'false');
          const label = hidden ? 'Mostrar pôster' : 'Esconder pôster';
          btn.setAttribute('aria-label', label);
          btn.dataset.tooltip = hidden ? 'Show Poster  (B)' : 'Hide Poster  (B)';
          btn.removeAttribute('title');
          // A escolha vale só enquanto a página está aberta (vale para todos
          // os animes e só muda quando o usuário mexe no botão). Ao sair e
          // entrar de novo no site ou atualizar, o pôster volta visível.
        }

        // Limpa a preferência antiga que ficava salva entre visitas.
        try { localStorage.removeItem(HIDE_KEY); } catch (_) {}
        setHidden(false, false);

        // ── Animação (técnica FLIP) ──
        // Mede as posições antes e depois da troca e anima cada bloco do
        // lightbox do ponto antigo até o novo, em vez de "pular". O pôster
        // some/aparece com fade + leve escala.
        const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
        const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const canAnimate = () => typeof Element.prototype.animate === 'function' && !reduceMotion();

        // O player do SFX tem transform/translate travados com !important no CSS
        // (animar "transform" nele não tem efeito). Ele usa o "translate" das
        // variáveis --sfx-flip-x/y, então o deslize é feito nelas.
        function flipSoundPlayer(el, dx, dy, duration, opacityFrom) {
          const from = { '--sfx-flip-x': dx + 'px', '--sfx-flip-y': dy + 'px' };
          const to = { '--sfx-flip-x': '0px', '--sfx-flip-y': '0px' };
          if (opacityFrom != null) { from.opacity = opacityFrom; to.opacity = 1; }
          try { el.animate([from, to], { duration, easing: EASE }); } catch (_) {}
        }

        function flowItems() {
          if (!lightboxFigure) return [];
          return Array.from(lightboxFigure.querySelectorAll(
            ':scope > *:not(.poster-lightbox-panel):not(.poster-lightbox-media), :scope > .poster-lightbox-panel > *'
          ));
        }

        // Quando o próximo anime não possui banner, o posterlightbox precisa
        // voltar do layout expandido para o layout com pôster. Fazemos a mesma
        // técnica FLIP da alternância manual: os blocos deslizam da posição
        // anterior para a nova, enquanto o pôster entra com fade + escala leve.
        function animatePosterHiddenFallback() {
          const media = lightbox.querySelector('.poster-lightbox-media');
          if (!lightbox.classList.contains('poster-hidden')
              || !lightbox.classList.contains('open')
              || !canAnimate() || !media || !lightboxFigure) {
            applyPosterHidden(false);
            return;
          }

          const items = flowItems();
          const firstRects = new Map();
          items.forEach(el => firstRects.set(el, el.getBoundingClientRect()));

          applyPosterHidden(false);
          // Força o recálculo do layout antes de obter as posições finais.
          const mediaRect = media.getBoundingClientRect();
          items.forEach(el => {
            const first = firstRects.get(el);
            const last = el.getBoundingClientRect();
            if (!first || (!first.width && !first.height) || (!last.width && !last.height)) return;
            const dx = first.left - last.left;
            const dy = first.top - last.top;
            if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
            if (el.id === 'posterLightboxSound') { flipSoundPlayer(el, dx, dy, 420, 0.84); return; }
            el.animate(
              [
                { transform: `translate(${dx}px, ${dy}px)`, opacity: 0.84 },
                { transform: 'translate(0, 0)', opacity: 1 }
              ],
              { duration: 420, easing: EASE }
            );
          });

          if (mediaRect.width > 0 && mediaRect.height > 0) {
            media.animate(
              [
                { opacity: 0, transform: 'translateX(-18px) scale(0.965)' },
                { opacity: 1, transform: 'translateX(0) scale(1)' }
              ],
              { duration: 420, easing: EASE }
            );
          }
        }

        function toggleAnimated() {
          const media = lightbox.querySelector('.poster-lightbox-media');
          const willHide = !lightbox.classList.contains('poster-hidden');
          if (lightboxFigure) lightboxFigure.scrollTop = 0;

          if (!canAnimate() || !media || !lightboxFigure) {
            setHidden(willHide, true);
            return;
          }

          // FIRST: posições atuais
          const items = flowItems();
          const first = new Map();
          items.forEach(el => first.set(el, el.getBoundingClientRect()));
          const mediaRect = media.getBoundingClientRect();

          // Ao esconder, o pôster real some do layout; uma cópia (ghost) fica no
          // lugar só durante o fade-out.
          let ghost = null;
          if (willHide && mediaRect.width > 0) {
            ghost = media.cloneNode(true);
            ghost.removeAttribute('id');
            ghost.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
            ghost.setAttribute('aria-hidden', 'true');
            const lbRect = lightbox.getBoundingClientRect();
            ghost.style.cssText =
              'position:fixed;margin:0;overflow:hidden;pointer-events:none;z-index:2;' +
              'left:' + (mediaRect.left - lbRect.left) + 'px;top:' + (mediaRect.top - lbRect.top) + 'px;' +
              'width:' + mediaRect.width + 'px;height:' + mediaRect.height + 'px;';
            ghost.style.setProperty('display', 'flex', 'important');
            ghost.style.setProperty('visibility', 'visible', 'important');
            lightbox.appendChild(ghost);
          }

          // LAST: aplica o novo estado e mede de novo
          setHidden(willHide, true);
          items.forEach(el => {
            const f = first.get(el);
            const l = el.getBoundingClientRect();
            if (!f || (!f.width && !f.height) || (!l.width && !l.height)) return;
            const dx = f.left - l.left;
            const dy = f.top - l.top;
            if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
            if (el.id === 'posterLightboxSound') { flipSoundPlayer(el, dx, dy, 320); return; }
            // INVERT + PLAY
            el.animate(
              [{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'translate(0,0)' }],
              { duration: 320, easing: EASE }
            );
          });

          if (ghost) {
            const a = ghost.animate(
              [{ opacity: 1, transform: 'translateX(0) scale(1)' }, { opacity: 0, transform: 'translateX(-14px) scale(0.94)' }],
              { duration: 240, easing: EASE, fill: 'forwards' }
            );
            const cleanup = () => ghost.remove();
            a.onfinish = cleanup;
            a.oncancel = cleanup;
          } else if (!willHide) {
            media.animate(
              [{ opacity: 0, transform: 'translateX(-14px) scale(0.94)' }, { opacity: 1, transform: 'translateX(0) scale(1)' }],
              { duration: 320, easing: EASE }
            );
          }
        }

        btn.addEventListener('click', function(e) {
          e.preventDefault();
          e.stopPropagation();
          toggleAnimated();
        });

        // Atalho "B": esconde/mostra o pôster (mesma ação do botão). Só age
        // com o lightbox aberto e quando o botão está disponível (anime com
        // banner, layout em que o botão aparece).
        document.addEventListener('keydown', function(e) {
          if (e.key !== 'b' && e.key !== 'B') return;
          if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
          if (!lightbox.classList.contains('open')) return;
          const t = e.target;
          const tag = (t && t.tagName) || '';
          if (t && (t.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')) return;
          if (window.getComputedStyle(btn).display === 'none') return;
          e.preventDefault();
          e.stopPropagation();
          toggleAnimated();
        }, true);
      })();

      let lastFocused = null;
      let currentItem = null;
      let sequelPosterDefaultSrc = '';
      let sequelPosterAltSrc = '';
      let sequelPosterActive = false;
      let sequelPosterToggleToken = 0;
      // Hover temporário nas tags de Watching Now / Announced Sequels:
      // mostra o pôster usado pela categoria e restaura o pôster ativo ao sair.
      let categoryTagPreviewActive = false;
      let categoryTagPreviewMode = '';
      let categoryTagPreviewToken = 0;
      let categoryTagPointerX = NaN;
      let categoryTagPointerY = NaN;
      document.addEventListener('pointermove', event => {
        if (event.pointerType === 'touch') return;
        categoryTagPointerX = event.clientX;
        categoryTagPointerY = event.clientY;
      }, { passive: true });
      function getCategoryTagAtPointer() {
        if (!lightboxList) return null;
        let node = Number.isFinite(categoryTagPointerX) && Number.isFinite(categoryTagPointerY)
          ? document.elementFromPoint(categoryTagPointerX, categoryTagPointerY)
          : null;
        let tag = node && node.closest
          ? node.closest('.list-tag[data-mode="watching"], .list-tag[data-mode="announced"]')
          : null;
        if (tag && lightboxList.contains(tag)) return tag;
        return lightboxList.querySelector(
          '.list-tag[data-mode="watching"]:hover, .list-tag[data-mode="announced"]:hover'
        );
      }
      // Referência compartilhada para a renderização do lightbox, já que o
      // listener delegado das tags vive em um bloco de escopo separado.
      let previewCategoryTagPosterFromRenderer = null;
      let randomPlanNavigation = false;
      // Quando o poster-lightbox é aberto pelo randomizer, ele fica
      // travado neste anime: sem navegação lateral por setas ou swipe.
      let randomPlanNavigationLocked = false;
      let randomPlanHistory = [];
      let randomPlanHistoryIndex = -1;
      const randomPlanCardCache = new Map();
      let pendingItem = null;
      let lightboxRenderToken = 0;

      function toggleSequelPoster(event) {
        if (!lightboxAnnounce?.classList.contains('is-sequel-toggle')) return;
        event.preventDefault();
        event.stopPropagation();
        const item = currentItem;
        const toggleToken = sequelPosterToggleToken;
        if (!item || !lightbox.classList.contains('open')) return;

        if (sequelPosterActive) {
          sequelPosterActive = false;
          lightboxAnnounce.classList.remove('is-sequel-active');
          lightboxAnnounce.setAttribute('aria-pressed', 'false');
          lightboxImg.src = sequelPosterDefaultSrc;
          updateAmbientFromPoster(sequelPosterDefaultSrc);
          updatePosterSoundPlayer(item, sequelPosterDefaultSrc);
          return;
        }

        preloadLightboxPoster(sequelPosterAltSrc, 'high').then(loaded => {
          if (!loaded || currentItem !== item || toggleToken !== sequelPosterToggleToken
            || !lightbox.classList.contains('open')) return;
          sequelPosterActive = true;
          lightboxAnnounce.classList.add('is-sequel-active');
          lightboxAnnounce.setAttribute('aria-pressed', 'true');
          lightboxImg.src = sequelPosterAltSrc;
          updateAmbientFromPoster(sequelPosterAltSrc);
          updatePosterSoundPlayer(item, sequelPosterAltSrc);
        });
      }

      if (lightboxAnnounce) {
        lightboxAnnounce.addEventListener('click', toggleSequelPoster);
        lightboxAnnounce.addEventListener('keydown', event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          toggleSequelPoster(event);
        });
      }

      // Cria o efeito sem baixar o mp3 até a primeira vez que ele tocar
      // (preload 'none'), economizando dados e memória no mobile.
      function createPosterAudio(src) {
        const audio = new Audio();
        audio.preload = 'none';
        audio.src = src;
        return audio;
      }

      // ── Som especial ao abrir o poster-lightbox do Re:ZERO ──
      const rezeroSound = createPosterAudio('assets/sounds/audio/re-zero.mp3');
      rezeroSound.loop = true;
      const REZERO_IDS = ['re-zero', 're-zero-4'];

      // ── Som especial ao abrir o poster-lightbox do JJK (sem loop) ──
      const jjkSound = createPosterAudio('assets/sounds/audio/jjk.mp3');
      jjkSound.loop = false;
      const JJK_IDS = ['jjk'];

      // ── Som especial ao abrir o poster-lightbox do AOT (sem loop) ──
      const aotSound = createPosterAudio('assets/sounds/audio/aot.mp3');
      aotSound.loop = false;
      const AOT_IDS = ['aot', 'rw-aot'];

      // ── Som especial ao abrir o poster-lightbox do One Piece (sem loop) ──
      const onePieceSound = createPosterAudio('assets/sounds/audio/one-piece.mp3');
      onePieceSound.loop = false;
      const ONE_PIECE_IDS = ['one-piece'];

      // ── Som especial ao abrir o poster-lightbox do Chainsaw Man (sem loop) ──
      const csmSound = createPosterAudio('assets/sounds/audio/chainsaw-man.mp3');
      csmSound.loop = false;
      const CSM_IDS = ['chainsaw-man', 'csm'];

      // ── Som especial ao abrir o poster-lightbox de Code Geass (sem loop) ──
      const codeGeassSound = createPosterAudio('assets/sounds/audio/code-geass.mp3');
      codeGeassSound.loop = false;
      const CODE_GEASS_IDS = ['code-geass'];

      // ── Som especial ao abrir o poster-lightbox do Cyberpunk (sem loop) ──
      const cyberSound = createPosterAudio('assets/sounds/audio/cyberpunk.mp3');
      cyberSound.loop = false;
      const CYBER_IDS = ['cyberpunk', 'cyberpunk-edgerunners', 'edgerunners'];

      // ── Som especial ao abrir o poster-lightbox de Hunter x Hunter (sem loop) ──
      const POSTER_SOUND_COVERS_DIR = 'assets/sounds/covers/';
      const hxhSound = createPosterAudio('assets/sounds/audio/hxh.mp3');
      hxhSound.loop = false;
      const HXH_IDS = ['hunter-x-hunter','hxh'];

      // ── Som especial ao abrir o poster-lightbox de Oshi no Ko (sem loop) ──
      const oshiNoKoSound = createPosterAudio('assets/sounds/audio/oshi-no-ko.mp3');
      oshiNoKoSound.loop = false;
      const OSHI_NO_KO_IDS = ['oshi-no-ko'];

      // ── Som especial ao abrir o poster-lightbox de Mushoku Tensei (sem loop) ──
      const mushokuTenseiSound = createPosterAudio('assets/sounds/audio/mushoku.mp3');
      mushokuTenseiSound.loop = false;
      const MUSHOKU_TENSEI_IDS = ['mushoku'];

      // ── Controle global e persistente dos efeitos do poster lightbox ──
      // O botão agora PAUSA/RETOMA o efeito (antes era mute). Estando pausado,
      // nenhum efeito novo começa sozinho ao abrir/trocar de pôster.
      const POSTER_SOUND_PAUSED_KEY = 'posterLightboxSoundPaused';
      const posterSoundEffects = [rezeroSound, jjkSound, aotSound, onePieceSound, csmSound, codeGeassSound, cyberSound, hxhSound, oshiNoKoSound, mushokuTenseiSound];
      let posterSoundPaused = false;
      try {
        posterSoundPaused = localStorage.getItem(POSTER_SOUND_PAUSED_KEY) === 'true';
        // Preferência antiga de mute: não vale mais.
        localStorage.removeItem('posterLightboxSoundMuted');
      } catch (e) {}

      // Mini player compacto: pôster, título do anime, tipo de faixa,
      // progresso e controle principal de play/pause.
      const SOUND_PAUSE_ICON_SVG = '<svg class="poster-lightbox-sound-pause" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor"></rect><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor"></rect></svg>';
      const SOUND_PLAY_ICON_SVG = '<svg class="poster-lightbox-sound-play" viewBox="0 0 24 24" aria-hidden="true"><polygon points="7 4 20 12 7 20" fill="currentColor"></polygon></svg>';
      const SOUND_LOOP_ICON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"></path><path d="M3 11V9a3 3 0 0 1 3-3h15"></path><path d="M7 22l-4-4 4-4"></path><path d="M21 13v2a3 3 0 0 1-3 3H3"></path></svg>';
      // Repetir (loop): preferência global e persistente. Sem preferência salva,
      // cada efeito mantém o próprio padrão (ex.: Re:ZERO já repetia).
      const POSTER_SOUND_LOOP_KEY = 'posterLightboxSoundLoop';
      try {
        const savedLoop = localStorage.getItem(POSTER_SOUND_LOOP_KEY);
        if (savedLoop === 'true' || savedLoop === 'false') {
          posterSoundEffects.forEach(audio => { audio.loop = savedLoop === 'true'; });
        }
      } catch (e) {}
      if (soundBtn) {
        soundBtn.innerHTML =
          '<span class="poster-lightbox-sound-art-wrap"><img class="poster-lightbox-sound-art" alt="" aria-hidden="true" style="display:none"></span>' +
          '<span class="poster-lightbox-sound-copy">' +
            '<span class="poster-lightbox-sound-title"></span>' +
            '<span class="poster-lightbox-sound-subtitle">SOUND EFFECT</span>' +
          '</span>' +
          '<span class="poster-lightbox-sound-progress"><span class="poster-lightbox-sound-progress-fill"></span><span class="poster-lightbox-sound-progress-thumb"></span></span>' +
          '<span class="poster-lightbox-sound-loop" role="button" tabindex="0" aria-label="Repetir sound effect" aria-pressed="false">' + SOUND_LOOP_ICON_SVG + '</span>' +
          '<span class="poster-lightbox-sound-control">' + SOUND_PAUSE_ICON_SVG + SOUND_PLAY_ICON_SVG + '</span>' +
          '<span class="poster-lightbox-sound-resize poster-lightbox-sound-resize--left" data-edge="left" aria-hidden="true"></span>' +
          '<span class="poster-lightbox-sound-resize poster-lightbox-sound-resize--right" data-edge="right" aria-hidden="true"></span>';
      }

      // Nome do arquivo da capa (sem extensão) de cada anime com SFX.
      function posterSoundCoverName(item) {
        if (!item || !item.id) return '';
        if (REZERO_IDS.includes(item.id)) return 're-zero';
        if (JJK_IDS.includes(item.id)) return 'jjk';
        if (AOT_IDS.includes(item.id)) return 'aot';
        if (ONE_PIECE_IDS.includes(item.id)) return 'one-piece';
        if (CSM_IDS.includes(item.id)) return 'chainsaw-man';
        if (CODE_GEASS_IDS.includes(item.id)) return 'code-geass';
        if (CYBER_IDS.includes(item.id)) return 'cyberpunk';
        if (HXH_IDS.includes(item.id)) return 'hxh';
        if (OSHI_NO_KO_IDS.includes(item.id)) return 'oshi-no-ko';
        if (MUSHOKU_TENSEI_IDS.includes(item.id)) return 'mushoku';
        return '';
      }

      // ── Velocidade 2x: segurar a tecla M ──
      // Toque rápido = play/pause (ao soltar). Segurar = 2x enquanto estiver
      // pressionada; ao soltar volta pra 1x sem pausar/tocar.
      const SFX_HOLD_MS = 350;
      let sfxHoldTimer = 0;
      let sfxMDown = false;
      let sfxFast = false;

      function applyPosterSoundRate() {
        const rate = sfxFast ? 2 : 1;
        posterSoundEffects.forEach(audio => { audio.playbackRate = rate; });
        const sub = soundBtn && soundBtn.querySelector('.poster-lightbox-sound-subtitle');
        if (sub) sub.textContent = sfxFast ? 'SOUND EFFECT · 2X' : 'SOUND EFFECT';
      }

      function resetPosterSoundRate() {
        clearTimeout(sfxHoldTimer);
        sfxHoldTimer = 0;
        sfxMDown = false;
        if (!sfxFast) return;
        sfxFast = false;
        applyPosterSoundRate();
      }

      // ── Barra de progresso do SFX: mais grossa, com marcador e clicável ──
      // Clicar ou arrastar na barra pula pra aquele ponto do áudio.
      if (!document.getElementById('posterSoundProgressStyle')) {
        const P = 'html body ' + '.poster-lightbox'.repeat(8) + ' .poster-lightbox-sound .poster-lightbox-sound-progress';
        const st = document.createElement('style');
        st.id = 'posterSoundProgressStyle';
        st.textContent = `
          ${P} {
            height: 4px !important;
            bottom: 8px !important;
            overflow: visible !important;
            background: rgba(255,255,255,0.16) !important;
            pointer-events: auto !important;
            cursor: pointer;
            touch-action: none;
            transition: height .16s ease, background-color .16s ease;
          }
          /* Capa do mesmo tamanho do miolo do player: do topo até a base da barra. */
          ${P.replace('.poster-lightbox-sound-progress', '.poster-lightbox-sound-art-wrap')} {
            flex: 0 0 48px !important;
            width: 48px !important;
            height: 48px !important;
          }
          @media (min-width: 761px) {
            ${P} { left: 74px !important; }
          }
          @media (max-width: 760px) {
            ${P} { left: 72px !important; }
          }
          /* Área de clique maior que a barra visível */
          ${P}::before {
            content: ''; position: absolute; left: 0; right: 0; top: -9px; bottom: -9px;
          }
          ${P} .poster-lightbox-sound-progress-fill {
            position: absolute; inset: 0;
            background: rgba(255,255,255,0.86) !important;
            box-shadow: none !important;
            filter: none !important;
          }
          ${P} .poster-lightbox-sound-progress-thumb {
            position: absolute; top: 50%; left: 0;
            width: 3px; height: 12px;
            background: #fff;
            transform: translate(-50%, -50%) scaleY(0);
            opacity: 0;
            transition: opacity .16s ease, transform .16s ease;
            pointer-events: none;
          }
          @media (hover: hover) and (pointer: fine) {
            ${P}:hover { height: 6px !important; background: rgba(255,255,255,0.22) !important; }
            ${P}:hover .poster-lightbox-sound-progress-thumb {
              opacity: 1; transform: translate(-50%, -50%) scaleY(1);
            }
          }
          html body ${'.poster-lightbox'.repeat(8)} .poster-lightbox-sound.is-scrubbing .poster-lightbox-sound-progress { height: 6px !important; }
          .poster-lightbox-sound.is-scrubbing .poster-lightbox-sound-progress-thumb {
            opacity: 1; transform: translate(-50%, -50%) scaleY(1);
          }
        `;
        document.head.appendChild(st);
      }

      // Botão de repetir ao lado do play/pause + espaço extra na barra de progresso.
      if (!document.getElementById('posterSoundLoopStyle')) {
        const Q = 'html body ' + '.poster-lightbox'.repeat(8) + ' .poster-lightbox-sound';
        const st2 = document.createElement('style');
        st2.id = 'posterSoundLoopStyle';
        st2.textContent = `
          ${Q} .poster-lightbox-sound-loop {
            position: relative;
            display: flex; flex: 0 0 44px; align-items: center; justify-content: center;
            width: 44px; height: 44px; margin-left: auto;
            border-radius: 0; border: 1px solid transparent; background: transparent;
            box-sizing: border-box;
            color: rgba(255,255,255,0.5); cursor: pointer;
            -webkit-tap-highlight-color: transparent;
            transition: background 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease, color 0.2s ease;
          }
          ${Q} .poster-lightbox-sound-loop + .poster-lightbox-sound-control { margin-left: 0 !important; }
          ${Q} .poster-lightbox-sound-loop svg { width: 17px; height: 17px; display: block; pointer-events: none; }
          @media (hover: hover) and (pointer: fine) {
            ${Q} .poster-lightbox-sound-loop:hover {
              border-color: transparent;
              background: rgba(255,255,255,0.13);
              box-shadow: inset 0 1px 0 rgba(255,255,255,0.1);
              color: #fff;
            }
            ${Q} .poster-lightbox-sound-loop.is-active:hover { color: #34d399; }
          }
          ${Q} .poster-lightbox-sound-loop:active { background: rgba(255,255,255,0.18); }
          ${Q} .poster-lightbox-sound-loop.is-active { color: #34d399; }
          ${Q} .poster-lightbox-sound-progress { right: 121px !important; }
          @media (max-width: 760px) {
            ${Q} .poster-lightbox-sound-loop { flex-basis: 40px; width: 40px; height: 40px; }
            ${Q} .poster-lightbox-sound-progress { right: 111px !important; }
          }
        `;
        document.head.appendChild(st2);
      }

      if (soundBtn) {
        const progressEl = soundBtn.querySelector('.poster-lightbox-sound-progress');
        let scrubId = null;

        // Os efeitos são criados com preload 'none': até o 1º play a duração é
        // NaN e não dá pra calcular o ponto do clique. Então, se a duração ainda
        // não é conhecida, pedimos só os metadados (leve) e guardamos o ponto
        // escolhido; assim que chegam, o seek é aplicado — sem precisar tocar.
        const applyPendingSeek = () => {
          const a = pendingSeekAudio;
          if (!a || !(a.duration > 0)) return;
          pendingSeekAudio = null;
          if (soundForItem(currentItem) !== a) return; // trocou de anime enquanto carregava
          try { a.currentTime = pendingSeekRatio * a.duration; } catch (err) {}
          soundProgShownSec = a.currentTime;
          setPosterSoundProgress(pendingSeekRatio);
        };
        posterSoundEffects.forEach(a => a.addEventListener('loadedmetadata', applyPendingSeek));

        const seekFromEvent = (e) => {
          const audio = soundForItem(currentItem);
          if (!audio) return;
          const r = progressEl.getBoundingClientRect();
          if (!r.width) return;
          const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
          if (!(audio.duration > 0)) {
            pendingSeekAudio = audio;
            pendingSeekRatio = ratio;
            setPosterSoundProgress(ratio); // a barra já acompanha o ponteiro
            if (audio.readyState === 0 && audio.preload !== 'metadata') {
              audio.preload = 'metadata';
              try { audio.load(); } catch (err) {}
            }
            return;
          }
          try { audio.currentTime = ratio * audio.duration; } catch (err) {}
          soundProgShownSec = audio.currentTime;
          setPosterSoundProgress(ratio);
        };
        if (progressEl) {
          progressEl.addEventListener('pointerdown', (e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            scrubId = e.pointerId;
            soundBtn.classList.add('is-scrubbing');
            try { progressEl.setPointerCapture(e.pointerId); } catch (err) {}
            seekFromEvent(e);
          });
          progressEl.addEventListener('pointermove', (e) => {
            if (e.pointerId !== scrubId) return;
            e.preventDefault();
            seekFromEvent(e);
          });
          const endScrub = (e) => {
            if (e.pointerId !== scrubId) return;
            scrubId = null;
            soundBtn.classList.remove('is-scrubbing');
            try { progressEl.releasePointerCapture(e.pointerId); } catch (err) {}
            updatePosterSoundButton();
          };
          progressEl.addEventListener('pointerup', endScrub);
          progressEl.addEventListener('pointercancel', endScrub);
          // Clique na barra não pode virar play/pause do player.
          progressEl.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); });
        }
      }

      // ── Capa do player de SFX: aceita .webp e .gif ──
      // Tenta cada extensão em ordem; se nenhuma existir, fica sem imagem.
      // Enquanto o SFX está pausado, o GIF congela (um frame é copiado pra um
      // canvas por cima); ao dar play, o canvas some e o GIF volta a animar.
      // Ao pausar depois de ter tocado, congela no frame em que parou; o 1º
      // frame só aparece enquanto o efeito ainda não tocou.
      const POSTER_SOUND_COVER_EXTS = ['webp', 'gif'];
      let soundCoverFrozen = false;
      let soundCoverPlaying = false;
      let soundCoverCanvas = null;
      let soundCoverFirstFrame = null; // { src, canvas } — 1º frame da capa atual
      let soundCoverStopFrame = null;  // { src, canvas } — frame mais recente capturado durante o play
      let soundCoverCaptureRaf = 0;    // loop que atualiza soundCoverStopFrame enquanto toca

      function getSoundCoverCanvas(art) {
        if (!soundCoverCanvas) {
          soundCoverCanvas = document.createElement('canvas');
          soundCoverCanvas.className = 'poster-lightbox-sound-art poster-lightbox-sound-art--frozen';
          soundCoverCanvas.setAttribute('aria-hidden', 'true');
          soundCoverCanvas.style.cssText = 'display:none;width:100%;height:100%;object-fit:cover;';
        }
        if (soundCoverCanvas.parentNode !== art.parentNode) art.parentNode.appendChild(soundCoverCanvas);
        return soundCoverCanvas;
      }

      // Roda em todo frame enquanto o SFX toca: guarda sempre o frame mais
      // recente do gif em soundCoverStopFrame, pra nunca depender de capturar
      // o frame certo exatamente no instante do pause.
      function captureSoundCoverFrame() {
        soundCoverCaptureRaf = 0;
        if (!soundCoverPlaying || !soundBtn) return;
        const art = soundBtn.querySelector('.poster-lightbox-sound-art:not(canvas)');
        if (art && art.parentNode) {
          const ready = art.getAttribute('src') && art.complete && art.naturalWidth > 0;
          if (ready) {
            try {
              const stop = document.createElement('canvas');
              stop.width = art.naturalWidth;
              stop.height = art.naturalHeight;
              stop.getContext('2d').drawImage(art, 0, 0);
              soundCoverStopFrame = { src: art.src, canvas: stop };
            } catch (e) {}
          }
        }
        if (soundCoverPlaying) soundCoverCaptureRaf = requestAnimationFrame(captureSoundCoverFrame);
      }

      function syncSoundCoverFreeze() {
        if (!soundBtn) return;
        const art = soundBtn.querySelector('.poster-lightbox-sound-art:not(canvas)');
        if (!art || !art.parentNode) return;
        const ready = art.getAttribute('src') && art.complete && art.naturalWidth > 0;
        if (!ready) return;
        const canvas = getSoundCoverCanvas(art);

        if (soundCoverPlaying && !soundCoverCaptureRaf) {
          soundCoverCaptureRaf = requestAnimationFrame(captureSoundCoverFrame);
        } else if (!soundCoverPlaying && soundCoverCaptureRaf) {
          cancelAnimationFrame(soundCoverCaptureRaf);
          soundCoverCaptureRaf = 0;
        }

        if (!soundCoverPlaying && !soundCoverFrozen) {
          try {
            // Usa o frame mais recente capturado durante o play; só cai pro
            // 1º frame se o efeito ainda nunca tiver tocado nessa capa.
            const frame = (soundCoverStopFrame && soundCoverStopFrame.src === art.src)
              ? soundCoverStopFrame.canvas
              : ((soundCoverFirstFrame && soundCoverFirstFrame.src === art.src)
                ? soundCoverFirstFrame.canvas : null);
            canvas.width = frame ? frame.width : art.naturalWidth;
            canvas.height = frame ? frame.height : art.naturalHeight;
            canvas.getContext('2d').drawImage(frame || art, 0, 0);
            art.style.display = 'none';
            canvas.style.display = 'block';
            soundCoverFrozen = true;
          } catch (e) {}
        } else if (soundCoverPlaying && soundCoverFrozen) {
          canvas.style.display = 'none';
          art.style.display = '';
          soundCoverFrozen = false;
        }
      }

      function loadPosterSoundCover(art, name) {
        const base = POSTER_SOUND_COVERS_DIR + name;
        if (art.dataset.coverBase === base && art.getAttribute('src')) {
          syncSoundCoverFreeze();
          return;
        }
        art.dataset.coverBase = base;
        soundCoverFrozen = false;
        soundCoverStopFrame = null;
        if (soundCoverCaptureRaf) { cancelAnimationFrame(soundCoverCaptureRaf); soundCoverCaptureRaf = 0; }
        if (soundCoverCanvas) soundCoverCanvas.style.display = 'none';
        art.style.display = 'none';
        art.removeAttribute('src');
        if (!name) return;
        let idx = 0;
        const tryNext = () => {
          if (art.dataset.coverBase !== base) return; // trocou de anime no meio
          if (idx >= POSTER_SOUND_COVER_EXTS.length) {
            art.style.display = 'none';
            art.removeAttribute('src');
            return;
          }
          art.src = base + '.' + POSTER_SOUND_COVER_EXTS[idx++];
        };
        art.onload = () => {
          if (art.dataset.coverBase !== base) return;
          const loadedSrc = art.src;
          art.style.display = '';
          // Carrega uma cópia separada: ela sempre começa no frame 0.
          const probe = new Image();
          probe.onload = () => {
            try {
              const c = document.createElement('canvas');
              c.width = probe.naturalWidth;
              c.height = probe.naturalHeight;
              c.getContext('2d').drawImage(probe, 0, 0);
              soundCoverFirstFrame = { src: loadedSrc, canvas: c };
            } catch (e) {}
            if (art.dataset.coverBase === base && soundCoverFrozen) {
              // Já congelou com o frame atual: troca pelo 1º frame.
              soundCoverFrozen = false;
            }
            if (art.dataset.coverBase === base) syncSoundCoverFreeze();
          };
          probe.src = loadedSrc;
          syncSoundCoverFreeze();
        };
        art.onerror = tryNext;
        tryNext();
      }

      function soundForItem(item) {
        if (!item || !item.id) return null;
        if (REZERO_IDS.includes(item.id)) return rezeroSound;
        if (JJK_IDS.includes(item.id)) return jjkSound;
        if (AOT_IDS.includes(item.id)) return aotSound;
        if (ONE_PIECE_IDS.includes(item.id)) return onePieceSound;
        if (CSM_IDS.includes(item.id)) return csmSound;
        if (CODE_GEASS_IDS.includes(item.id)) return codeGeassSound;
        if (CYBER_IDS.includes(item.id)) return cyberSound;
        if (HXH_IDS.includes(item.id)) return hxhSound;
        if (OSHI_NO_KO_IDS.includes(item.id)) return oshiNoKoSound;
        if (MUSHOKU_TENSEI_IDS.includes(item.id)) return mushokuTenseiSound;
        return null;
      }

      function itemHasPosterSound(item) {
        if (!item || !item.id) return false;
        return REZERO_IDS.includes(item.id)
          || JJK_IDS.includes(item.id)
          || AOT_IDS.includes(item.id)
          || ONE_PIECE_IDS.includes(item.id)
          || CSM_IDS.includes(item.id)
          || CODE_GEASS_IDS.includes(item.id)
          || CYBER_IDS.includes(item.id)
          || HXH_IDS.includes(item.id)
          || OSHI_NO_KO_IDS.includes(item.id)
          || MUSHOKU_TENSEI_IDS.includes(item.id);
      }

      // ── Barra de progresso 100% fluida ──
      // A barra usa transform: scaleX (composição na GPU, sem layout) e é
      // atualizada a cada frame. Como alguns navegadores atualizam currentTime
      // em degraus, o tempo é interpolado entre as leituras.
      let soundProgressRaf = 0;
      let soundProgFill = null;
      let soundProgThumb = null;
      let soundProgLastCT = -1;
      let soundProgStamp = 0;
      let soundProgShownSec = 0;
      // Seek pedido antes da duração do áudio ser conhecida (ver seekFromEvent).
      let pendingSeekAudio = null;
      let pendingSeekRatio = 0;

      function setPosterSoundProgress(p) {
        if (!soundProgFill && soundBtn) soundProgFill = soundBtn.querySelector('.poster-lightbox-sound-progress-fill');
        if (soundProgFill) soundProgFill.style.transform = 'scaleX(' + p + ')';
        if (!soundProgThumb && soundBtn) soundProgThumb = soundBtn.querySelector('.poster-lightbox-sound-progress-thumb');
        if (soundProgThumb) soundProgThumb.style.left = (p * 100) + '%';
      }

      function computePosterSoundProgress(audio, smooth) {
        const duration = audio && Number.isFinite(audio.duration) ? audio.duration : 0;
        if (!(duration > 0)) {
          soundProgShownSec = 0;
          // Seek pedido antes dos metadados chegarem: a barra segura essa posição.
          return (audio && audio === pendingSeekAudio) ? pendingSeekRatio : 0;
        }
        let t = audio.currentTime;
        if (smooth) {
          const now = performance.now();
          if (t !== soundProgLastCT) { soundProgLastCT = t; soundProgStamp = now; }
          t += Math.min(0.25, (now - soundProgStamp) / 1000 * (audio.playbackRate || 1));
          // Evita "voltar um pouquinho" quando a leitura real chega atrasada;
          // recuos grandes (replay/seek) são aceitos normalmente.
          if (t < soundProgShownSec && soundProgShownSec - t < 0.3) t = soundProgShownSec;
        }
        soundProgShownSec = Math.min(duration, Math.max(0, t));
        return soundProgShownSec / duration;
      }

      function tickPosterSoundProgress() {
        soundProgressRaf = 0;
        const audio = soundForItem(currentItem);
        if (!audio || audio.paused || audio.ended || posterSoundPaused) {
          setPosterSoundProgress(computePosterSoundProgress(audio, false));
          return;
        }
        setPosterSoundProgress(computePosterSoundProgress(audio, true));
        soundProgressRaf = requestAnimationFrame(tickPosterSoundProgress);
      }

      function updatePosterSoundButton() {
        if (!soundBtn) return;
        const activeAudio = soundForItem(currentItem);
        const isPlaying = !!activeAudio && !posterSoundPaused && !activeAudio.paused && !activeAudio.ended;
        const pauseIcon = soundBtn.querySelector('.poster-lightbox-sound-pause');
        const playIcon = soundBtn.querySelector('.poster-lightbox-sound-play');
        if (pauseIcon) pauseIcon.style.display = isPlaying ? '' : 'none';
        if (playIcon) playIcon.style.display = isPlaying ? 'none' : '';
        // Barra de progresso: enquanto toca, é redesenhada a cada frame
        // (requestAnimationFrame) em vez de só a cada 'timeupdate' (~4x/s).
        if (isPlaying) {
          if (!soundProgressRaf) soundProgressRaf = requestAnimationFrame(tickPosterSoundProgress);
        } else {
          if (soundProgressRaf) cancelAnimationFrame(soundProgressRaf);
          soundProgressRaf = 0;
          setPosterSoundProgress(computePosterSoundProgress(activeAudio, false));
        }
        soundCoverPlaying = isPlaying;
        syncSoundCoverFreeze();
        soundBtn.classList.toggle('is-playing', isPlaying);
        soundBtn.setAttribute('aria-pressed', isPlaying ? 'true' : 'false');
        soundBtn.setAttribute('aria-label', (isPlaying ? 'Pause' : 'Play') + ' sound effect');
        soundBtn.dataset.tooltip = (isPlaying ? 'Pause' : 'Play') + ' Sound Effect  (M)';
        const loopEl = soundBtn.querySelector('.poster-lightbox-sound-loop');
        if (loopEl) {
          const loopOn = !!activeAudio && activeAudio.loop === true;
          loopEl.classList.toggle('is-active', loopOn);
          loopEl.setAttribute('aria-pressed', loopOn ? 'true' : 'false');
          loopEl.setAttribute('aria-label', loopOn ? 'Loop sound effect: on' : 'Loop sound effect: off');
        }
      }

      // Alinha o lado direito do mini player com a borda real dos blocos
      // visíveis do painel. A posição é calculada pelos elementos renderizados,
      // e não pela largura externa do painel (que inclui padding).
      // Se o player foi arrastado/redimensionado, mantém o mesmo left absoluto
      // mesmo que a posição base mude (outro anime, outro tamanho de pôster).
      function reanchorPosterSoundDrag() {
        if (soundDragAbsLeft === null || !soundBtn) return;
        const placed = soundBtn.getBoundingClientRect();
        const baseLeft = placed.left - soundDragX;
        const vw = document.documentElement.clientWidth;
        const minX = -baseLeft;
        const maxX = vw - placed.width - baseLeft;
        soundDragX = Math.min(maxX, Math.max(minX, soundDragAbsLeft - baseLeft));
        soundBtn.style.setProperty('--sfx-dx', soundDragX + 'px');
      }

      function alignPosterSoundPlayer() {
        if (!soundBtn || !lightbox) return;

        // Mobile e desktop: o player fica no fluxo do conteúdo, como um bloco
        // normal, 100% da largura. Mobile: no grid da figura. Desktop: no painel
        // da direita, logo abaixo da ficha técnica (antes do MyAnimeList).
        const figureEl = lightbox.querySelector('.poster-lightbox-figure');
        const isMobile = window.matchMedia('(max-width: 760px)').matches;

        // No layout alternativo, o player permanece dentro da caixa SFX,
        // logo abaixo de True Characters. O elemento original é reaproveitado
        // para preservar áudio, controles, progresso e estado.
        if (!isMobile && newPosterStyleActive) {
          const charactersCol = newPosterTabPanel?.querySelector('.new-posterlightbox-details-col--characters');
          const sfxPanel = charactersCol?.querySelector('.new-posterlightbox-sfx-panel');
          // Nunca solta o player diretamente na coluna: ele deve ficar dentro
          // da caixa SFX. Sem som cadastrado, mantém o botão fora do painel e
          // oculto pela ausência da classe .visible.
          const sfxTarget = soundBtn.classList.contains('visible') ? sfxPanel : null;
          if (sfxTarget) {
            if (soundBtn.parentNode !== sfxTarget) sfxTarget.appendChild(soundBtn);
            resetPosterSoundDrag();
            ['--poster-sound-player-right', 'left', 'right', 'top', 'bottom', 'margin-left', 'margin-right']
              .forEach(p => soundBtn.style.removeProperty(p));
          } else if (soundBtn.parentNode !== lightbox) {
            lightbox.appendChild(soundBtn);
            resetPosterSoundDrag();
          }
          return;
        }

        if (isMobile) {
          if (figureEl && (soundBtn.parentNode !== figureEl || figureEl.lastElementChild !== soundBtn)) {
            figureEl.appendChild(soundBtn);
          }
        } else {
          const panelEl = lightbox.querySelector('.poster-lightbox-panel');
          const malEl = (typeof lightboxMal !== 'undefined' && lightboxMal && lightboxMal.parentNode === panelEl) ? lightboxMal : null;
          if (panelEl) {
            if (malEl) {
              if (soundBtn.parentNode !== panelEl || soundBtn.nextElementSibling !== malEl) panelEl.insertBefore(soundBtn, malEl);
            } else if (soundBtn.parentNode !== panelEl || panelEl.lastElementChild !== soundBtn) {
              panelEl.appendChild(soundBtn);
            }
          } else if (figureEl && soundBtn.parentNode !== figureEl) {
            figureEl.appendChild(soundBtn);
          }
        }
        resetPosterSoundDrag(); // sem arrastar/redimensionar: descarta deslocamento e largura
        ['--poster-sound-player-right', 'left', 'right', 'top', 'bottom', 'margin-left', 'margin-right']
          .forEach(p => soundBtn.style.removeProperty(p));
      }

      const soundPlayerAnchorSelector =
        '.poster-lightbox-list, .rank-meta, .rank-mal, .poster-lightbox-more-info, ' +
        '.poster-lightbox-characters:not(:empty), .poster-lightbox-fillers';
      const soundPlayerPositionObserver = typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => requestAnimationFrame(alignPosterSoundPlayer))
        : null;

      function observePosterSoundLayout() {
        if (!soundPlayerPositionObserver || !lightbox) return;
        const figure = lightbox.querySelector('.poster-lightbox-figure');
        if (figure) soundPlayerPositionObserver.observe(figure);
        if (lightboxImg) soundPlayerPositionObserver.observe(lightboxImg);
        figure?.querySelectorAll(soundPlayerAnchorSelector).forEach(el => {
          soundPlayerPositionObserver.observe(el);
        });
      }

      observePosterSoundLayout();
      window.addEventListener('resize', alignPosterSoundPlayer, { passive: true });
      if (lightboxImg) {
        lightboxImg.addEventListener('load', () => requestAnimationFrame(alignPosterSoundPlayer));
      }

      function updatePosterSoundPlayer(item, posterSrc) {
        if (!soundBtn || !item) return;
        // Sincroniza a visibilidade pelo anime atual sempre que o pôster muda.
        const hasSoundEffect = itemHasPosterSound(item);
        soundBtn.classList.toggle('visible', hasSoundEffect);
        soundBtn.setAttribute('aria-hidden', hasSoundEffect ? 'false' : 'true');
        soundBtn.tabIndex = hasSoundEffect ? 0 : -1;
        const sfxPanel = newPosterTabPanel?.querySelector('.new-posterlightbox-sfx-panel');
        if (sfxPanel) sfxPanel.classList.toggle('is-hidden', !hasSoundEffect);
        const titleNode = soundBtn.querySelector('.poster-lightbox-sound-title');
        const art = soundBtn.querySelector('.poster-lightbox-sound-art');
        const titleEl = item.querySelector('.title-anime');
        const cardPoster = item.querySelector('.poster-wrap img.thumb');
        const title = (titleEl && titleEl.textContent.trim()) || item.id || 'Anime';
        if (titleNode) titleNode.textContent = title;
        if (art) {
          // Cada anime com SFX tem a própria capa em assets/sounds/covers/<id>.webp.
          // Se o arquivo não existir, a capa fica sem imagem.
          art.loading = 'eager';
          art.decoding = 'async';
          loadPosterSoundCover(art, posterSoundCoverName(item));
        }
        updatePosterSoundButton();
        observePosterSoundLayout();
        requestAnimationFrame(() => {
          alignPosterSoundPlayer();
          requestAnimationFrame(alignPosterSoundPlayer);
        });
        setTimeout(alignPosterSoundPlayer, 120);
        setTimeout(alignPosterSoundPlayer, 450);
      }

      // ── Arrastar o mini player ──
      // Segurar e arrastar move o player (via variáveis --sfx-dx/--sfx-dy que
      // alimentam a propriedade CSS `translate`). A posição volta ao normal ao
      // fechar o lightbox ou trocar de anime. Um arrasto não dispara play/pause.
      let soundDragX = 0;
      let soundDragY = 0;
      let soundDragSuppressClick = false;
      // Posição horizontal absoluta (left) onde o player foi solto. Ao trocar de
      // anime a borda dos blocos pode mudar; o deslocamento é recalculado para
      // o player continuar exatamente no mesmo ponto da tela.
      let soundDragAbsLeft = null;

      function applyPosterSoundDrag() {
        if (!soundBtn) return;
        soundBtn.style.setProperty('--sfx-dx', soundDragX + 'px');
        soundBtn.style.setProperty('--sfx-dy', soundDragY + 'px');
      }

      function resetPosterSoundDrag() {
        if (typeof hidePosterSoundTip === 'function') hidePosterSoundTip();
        soundDragX = 0;
        soundDragY = 0;
        soundDragSuppressClick = false;
        soundDragAbsLeft = null;
        if (!soundBtn) return;
        soundBtn.classList.remove('is-dragging');
        soundBtn.style.removeProperty('--sfx-dx');
        soundBtn.style.removeProperty('--sfx-dy');
        soundBtn.style.removeProperty('width');
      }

      if (soundBtn) {
        let dragPointerId = null;
        let dragStartX = 0, dragStartY = 0;
        let dragOriginX = 0, dragOriginY = 0;
        let dragBase = null;
        let dragActive = false;

        soundBtn.addEventListener('pointerdown', function(e) {
          return; // sem arrastar
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          if (e.target.closest && e.target.closest('.poster-lightbox-sound-resize')) return;
          dragPointerId = e.pointerId;
          dragStartX = e.clientX;
          dragStartY = e.clientY;
          dragOriginX = soundDragX;
          dragOriginY = soundDragY;
          dragActive = false;
          // Posição sem o deslocamento atual: usada para manter o player na tela.
          const r = soundBtn.getBoundingClientRect();
          dragBase = { left: r.left - soundDragX, top: r.top - soundDragY, width: r.width, height: r.height };
        });

        soundBtn.addEventListener('pointermove', function(e) {
          if (e.pointerId !== dragPointerId) return;
          const dx = e.clientX - dragStartX;
          const dy = e.clientY - dragStartY;
          if (!dragActive) {
            if (Math.hypot(dx, dy) < 5) return;
            dragActive = true;
            soundBtn.classList.add('is-dragging');
            try { soundBtn.setPointerCapture(e.pointerId); } catch (err) {}
          }
          const vw = document.documentElement.clientWidth;
          const vh = window.innerHeight;
          const minX = -dragBase.left;
          const maxX = vw - dragBase.width - dragBase.left;
          const minY = -dragBase.top;
          const maxY = vh - dragBase.height - dragBase.top;
          soundDragX = Math.min(maxX, Math.max(minX, dragOriginX + dx));
          soundDragY = Math.min(maxY, Math.max(minY, dragOriginY + dy));
          soundDragAbsLeft = dragBase.left + soundDragX;
          applyPosterSoundDrag();
          e.preventDefault();
        });

        const endDrag = function(e) {
          if (e.pointerId !== dragPointerId) return;
          dragPointerId = null;
          if (dragActive) {
            dragActive = false;
            // O click que vem logo após soltar o arrasto não deve dar play/pause.
            soundDragSuppressClick = true;
            setTimeout(() => { soundDragSuppressClick = false; }, 0);
            soundBtn.classList.remove('is-dragging');
            try { soundBtn.releasePointerCapture(e.pointerId); } catch (err) {}
          }
        };
        soundBtn.addEventListener('pointerup', endDrag);
        soundBtn.addEventListener('pointercancel', endDrag);
        // Impede o arrasto nativo da imagem da capa.
        soundBtn.addEventListener('dragstart', e => e.preventDefault());

        // ── Redimensionar na horizontal ──
        // Alças nas bordas esquerda e direita. A borda esquerda cresce para a
        // esquerda (o lado direito fica alinhado com os blocos); a direita cresce
        // para a direita (o lado esquerdo fica parado, compensando o deslocamento).
        const SFX_MIN_W = 220;
        const SFX_MAX_W = 640;
        soundBtn.querySelectorAll('.poster-lightbox-sound-resize').forEach(function(handle) {
          const edge = handle.getAttribute('data-edge');
          let rId = null, rStartX = 0, rStartW = 0, rStartDX = 0, rLeft = 0, rRight = 0, rActive = false;

          handle.addEventListener('pointerdown', function(e) {
            return; // sem redimensionar
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            e.stopPropagation();
            e.preventDefault();
            const r = soundBtn.getBoundingClientRect();
            rId = e.pointerId;
            rStartX = e.clientX;
            rStartW = r.width;
            rStartDX = soundDragX;
            rLeft = r.left;
            rRight = r.right;
            rActive = true;
            soundBtn.classList.add('is-resizing');
            try { handle.setPointerCapture(e.pointerId); } catch (err) {}
          });

          handle.addEventListener('pointermove', function(e) {
            if (!rActive || e.pointerId !== rId) return;
            const vw = document.documentElement.clientWidth;
            const dx = e.clientX - rStartX;
            let w;
            let desiredLeft;
            if (edge === 'left') {
              w = Math.min(Math.min(SFX_MAX_W, rRight), Math.max(SFX_MIN_W, rStartW - dx));
              desiredLeft = rRight - w;   // borda direita parada
            } else {
              w = Math.min(Math.min(SFX_MAX_W, vw - rLeft), Math.max(SFX_MIN_W, rStartW + dx));
              desiredLeft = rLeft;        // borda esquerda parada
            }
            soundBtn.style.setProperty('width', w + 'px', 'important');
            // Independe de o layout estar ancorado pela esquerda (padrão no
            // pôster) ou pela direita (blocos): mede onde o player ficou e
            // compensa com o deslocamento.
            const placedNow = soundBtn.getBoundingClientRect();
            soundDragX += desiredLeft - placedNow.left;
            soundDragAbsLeft = desiredLeft;
            applyPosterSoundDrag();
            e.preventDefault();
          });

          const endResize = function(e) {
            if (!rActive || e.pointerId !== rId) return;
            rActive = false;
            rId = null;
            soundBtn.classList.remove('is-resizing');
            try { handle.releasePointerCapture(e.pointerId); } catch (err) {}
            soundDragSuppressClick = true;
            setTimeout(() => { soundDragSuppressClick = false; }, 0);
          };
          handle.addEventListener('pointerup', endResize);
          handle.addEventListener('pointercancel', endResize);
          handle.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); });
        });
      }

      // ── Tooltip do mini player (elemento próprio) ──
      // Fica abaixo do player e o acompanha ao arrastar/redimensionar. Usa o
      // mesmo texto de data-tooltip (Play/Pause Sound Effect (M)).
      const soundTip = document.createElement('div');
      soundTip.className = 'poster-lightbox-sound-tip';
      soundTip.setAttribute('aria-hidden', 'true');
      if (lightbox) lightbox.appendChild(soundTip);
      let soundTipRaf = 0;

      // Atraso até o tooltip aparecer depois de parar o mouse sobre o player.
      const SOUND_TIP_DELAY_MS = 5000;
      let soundTipTimer = 0;

      function hidePosterSoundTip() {
        if (soundTipTimer) clearTimeout(soundTipTimer);
        soundTipTimer = 0;
        soundTip.classList.remove('is-on');
        if (soundTipRaf) cancelAnimationFrame(soundTipRaf);
        soundTipRaf = 0;
      }

      function renderPosterSoundTip() {
        soundTipRaf = 0;
        if (!soundBtn || !soundTip.classList.contains('is-on')) return;
        if (!soundBtn.classList.contains('visible')) { hidePosterSoundTip(); return; }
        const text = soundBtn.dataset.tooltip || '';
        if (soundTip.textContent !== text) soundTip.textContent = text;
        soundTip.classList.toggle('is-suppressed',
          soundBtn.classList.contains('is-dragging') || soundBtn.classList.contains('is-resizing'));
        const r = soundBtn.getBoundingClientRect();
        soundTip.style.left = (r.left + r.width / 2) + 'px';
        soundTip.style.top = (r.bottom + 7) + 'px';
        soundTipRaf = requestAnimationFrame(renderPosterSoundTip);
      }

      if (soundBtn) {
        soundBtn.addEventListener('pointerenter', function(e) {
          if (e.pointerType && e.pointerType !== 'mouse') return;
          if (soundTipTimer) clearTimeout(soundTipTimer);
          soundTipTimer = setTimeout(function() {
            soundTipTimer = 0;
            if (!soundBtn.matches(':hover')) return;
            soundTip.classList.add('is-on');
            if (!soundTipRaf) soundTipRaf = requestAnimationFrame(renderPosterSoundTip);
          }, SOUND_TIP_DELAY_MS);
        });
        soundBtn.addEventListener('pointerleave', hidePosterSoundTip);
      }

      function togglePosterSoundLoop() {
        const activeAudio = soundForItem(currentItem);
        const next = !(activeAudio && activeAudio.loop === true);
        posterSoundEffects.forEach(audio => { audio.loop = next; });
        try { localStorage.setItem(POSTER_SOUND_LOOP_KEY, String(next)); } catch (e) {}
        // Se o efeito já tinha terminado e o loop foi ligado, volta a tocar.
        if (next && activeAudio && activeAudio.ended && !posterSoundPaused && lightbox.classList.contains('open')) {
          try { activeAudio.currentTime = 0; activeAudio.play().catch(() => {}); } catch (e) {}
        }
        updatePosterSoundButton();
      }

      if (soundBtn) {
        const loopBtnEl = soundBtn.querySelector('.poster-lightbox-sound-loop');
        if (loopBtnEl) {
          loopBtnEl.addEventListener('pointerdown', e => e.stopPropagation());
          loopBtnEl.addEventListener('click', e => {
            e.preventDefault();
            e.stopPropagation();
            togglePosterSoundLoop();
          });
          loopBtnEl.addEventListener('keydown', e => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            togglePosterSoundLoop();
          });
        }
      }

      function togglePosterSound() {
        const activeAudio = soundForItem(currentItem);
        const activeIsPlaying = !!activeAudio && !activeAudio.paused && !activeAudio.ended;
        // O controle atua como um player: pausa se estiver tocando e dá
        // play/replay quando estiver parado ou quando o efeito já terminou.
        posterSoundPaused = activeIsPlaying;
        try {
          localStorage.setItem(POSTER_SOUND_PAUSED_KEY, String(posterSoundPaused));
        } catch (e) {}

        if (posterSoundPaused) {
          posterSoundEffects.forEach(audio => { if (!audio.paused) audio.pause(); });
        } else if (lightbox.classList.contains('open') && activeAudio) {
          try {
            if (activeAudio.ended || (Number.isFinite(activeAudio.duration) && activeAudio.duration > 0
              && activeAudio.currentTime >= activeAudio.duration - 0.05)) {
              activeAudio.currentTime = 0;
            }
            activeAudio.play().catch(() => {});
          } catch (e) {}
        }
        updatePosterSoundButton();
      }

      // Mantém o ícone e a barra sincronizados com o estado real do áudio,
      // inclusive quando o efeito termina naturalmente.
      posterSoundEffects.forEach(audio => {
        ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'durationchange'].forEach(eventName => {
          audio.addEventListener(eventName, () => {
            if (soundForItem(currentItem) === audio) updatePosterSoundButton();
          });
        });
      });

      updatePosterSoundButton();

      // ── Fade-out suave para os sound effects (usado ao fechar o lightbox) ──
      const _audioFadeTimers = new WeakMap();

      function fadeOutAudio(audio, duration = 1800) {
        if (!audio) return;
        const existingTimer = _audioFadeTimers.get(audio);
        if (existingTimer) {
          clearInterval(existingTimer);
          _audioFadeTimers.delete(audio);
        }
        if (audio.paused) {
          // Já estava pausado (pelo botão ou porque terminou): só volta ao
          // início, pra próxima vez não retomar do meio.
          audio.currentTime = 0;
          return;
        }
        const steps = 20;
        const stepTime = duration / steps;
        const startVolume = audio.volume > 0 ? audio.volume : 1;
        const volumeStep = startVolume / steps;
        let currentStep = 0;
        const timer = setInterval(() => {
          currentStep++;
          const newVolume = Math.max(0, startVolume - (volumeStep * currentStep));
          audio.volume = newVolume;
          if (currentStep >= steps || newVolume <= 0) {
            clearInterval(timer);
            _audioFadeTimers.delete(audio);
            audio.pause();
            audio.currentTime = 0;
            audio.volume = startVolume;
          }
        }, stepTime);
        _audioFadeTimers.set(audio, timer);
      }

      function stopAudioInstantly(audio) {
        if (!audio) return;
        const existingTimer = _audioFadeTimers.get(audio);
        if (existingTimer) {
          clearInterval(existingTimer);
          _audioFadeTimers.delete(audio);
        }
        audio.pause();
        audio.currentTime = 0;
        if (audio.volume === 0) audio.volume = 1;
      }

      // ── Sistema de notas (Story / Animation / Characters / Ending) ──
      const META_STORAGE_KEY = 'myanimerank_meta';
      const META_FIELDS = [
        { key: 'studio',  label: 'Studio',    placeholder: 'br' },
        { key: 'season',  label: 'Year', placeholder: 'br' },
        { key: 'rewatch', label: 'Rewatch',   placeholder: 'patapim' }
      ];

      // ── SCORE ao vivo do MyAnimeList ──
      // Campo extra que aparece à esquerda do Studio, só quando o anime
      // tem um "malUrl" cadastrado (Watching Now / Plan to Watch — ver
      // showItem/renderMeta). O número vem direto da API pública do
      // Jikan-Edge (serviço comunitário compatível com dados públicos do MAL), então
      // se a nota mudar lá no MAL, ela muda sozinha aqui também — sem
      // precisar editar nada no site. O valor fica em cache (localStorage)
      // por algumas horas pra não bater na API toda hora à toa.
      const SCORE_FIELD = { key: 'score', label: 'MAL Score', placeholder: '–' };
      // V2 evita reaproveitar resultados vazios gravados quando a API antiga
      // do Jikan já estava encerrada. Notas numéricas do cache antigo são migradas.
      const MAL_SCORE_CACHE_KEY = 'myanimerank_mal_score_cache_v2';
      const MAL_SCORE_LEGACY_CACHE_KEY = 'myanimerank_mal_score_cache';
      const MAL_SCORE_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 horas (nota já existe)
      // Quando o anime ainda não estreou (ou a nota do MAL ainda não
      // existe), o cache dura bem menos — assim, assim que ele ganhar
      // nota lá no MAL, o site pega isso rápido, sem ficar preso num
      // "sem nota" antigo por 6h.
      const MAL_SCORE_NULL_TTL_MS = 30 * 60 * 1000; // 30 minutos

      function extractMalId(malUrl) {
        if (!malUrl) return null;
        const m = String(malUrl).match(/myanimelist\.net\/anime\/(\d+)/i);
        return m ? m[1] : null;
      }

      function loadMalScoreCache() {
        try {
          const current = localStorage.getItem(MAL_SCORE_CACHE_KEY);
          if (current) {
            const parsed = JSON.parse(current);
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
          }

          // Preserva notas válidas já guardadas, mas descarta respostas vazias
          // antigas que poderiam manter o campo sem nota mesmo após a migração.
          const legacy = JSON.parse(localStorage.getItem(MAL_SCORE_LEGACY_CACHE_KEY) || '{}');
          const migrated = {};
          if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
            Object.entries(legacy).forEach(([id, entry]) => {
              if (entry && typeof entry.score === 'number' && Number.isFinite(entry.score)) {
                migrated[id] = entry;
              }
            });
          }
          if (Object.keys(migrated).length) {
            localStorage.setItem(MAL_SCORE_CACHE_KEY, JSON.stringify(migrated));
          }
          return migrated;
        } catch (e) {
          return {};
        }
      }

      function saveMalScoreCache(cache) {
        try {
          localStorage.setItem(MAL_SCORE_CACHE_KEY, JSON.stringify(cache));
        } catch (e) {}
      }

      function getCachedMalScore(malId) {
        if (!malId) return null;
        const cache = loadMalScoreCache();
        return cache[malId] || null;
      }

      function setCachedMalScore(malId, score) {
        if (!malId) return;
        const cache = loadMalScoreCache();
        cache[malId] = { score: score, ts: Date.now() };
        saveMalScoreCache(cache);
      }

      function formatMalScoreText(score) {
        return (typeof score === 'number' && !isNaN(score)) ? score.toFixed(2) : '–';
      }

      // ── Limite de requisições do Jikan ──
      // A API pública permite ~3 chamadas por segundo E ~60 por minuto.
      // Aqui as duas regras são respeitadas, com uma margem de segurança:
      //  • espaço mínimo entre chamadas;
      //  • teto de chamadas numa janela móvel de 60s;
      //  • se vier 429 (ou erro de servidor/rede), pausa TUDO e tenta de
      //    novo com espera crescente (respeita o Retry-After se existir);
      //  • a mesma nota nunca é pedida duas vezes ao mesmo tempo;
      //  • erro temporário NÃO apaga a nota que já estava no cache.
      const JIKAN_MIN_GAP_MS = 400;
      const JIKAN_MAX_PER_MINUTE = 50;
      const JIKAN_MAX_RETRIES = 2;
      const JIKAN_TIMEOUT_MS = 6000;
      let jikanQueueTail = Promise.resolve();
      let jikanRequestTimes = [];
      let jikanBlockedUntil = 0;
      const jikanInFlight = new Map();

      function jikanSleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
      }

      async function waitForJikanSlot() {
        for (;;) {
          const now = Date.now();
          jikanRequestTimes = jikanRequestTimes.filter(t => now - t < 60000);
          const last = jikanRequestTimes.length ? jikanRequestTimes[jikanRequestTimes.length - 1] : 0;
          const waits = [jikanBlockedUntil - now, last + JIKAN_MIN_GAP_MS - now];
          if (jikanRequestTimes.length >= JIKAN_MAX_PER_MINUTE) {
            waits.push(jikanRequestTimes[0] + 60000 - now);
          }
          const wait = Math.max(...waits, 0);
          if (wait <= 0) {
            jikanRequestTimes.push(now);
            return;
          }
          await jikanSleep(wait);
        }
      }

      // Executa as tarefas uma de cada vez, na ordem em que chegaram.
      function queueMalFetch(task) {
        const result = jikanQueueTail.then(task);
        jikanQueueTail = result.catch(() => {});
        return result;
      }

      // GET direto no Jikan-Edge, respeitando fila, limite, timeout e retry.
      // A API pública antiga api.jikan.moe foi descontinuada; esta alternativa
      // mantém os endpoints por ID e oferece CORS aberto para uso no navegador.
      // Resolve com o JSON, ou null se o recurso não existe (404).
      // Rejeita só quando a API está indisponível.
      const JIKAN_BASE = 'https://jikan.lucashdo.com/v1';

      // Uma tentativa de GET com timeout. Devolve { ok, json, status, res }
      // (status = null quando não houve resposta: timeout/rede/bloqueio).
      async function jikanFetchOnce(url) {
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), JIKAN_TIMEOUT_MS) : null;
        try {
          const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
          if (!res.ok) return { ok: false, json: null, status: res.status, res };
          const json = await res.json();
          return { ok: true, json, status: 200 };
        } catch (e) {
          return { ok: false, json: null, status: null };
        } finally {
          if (timer) clearTimeout(timer);
        }
      }

      async function jikanGetJson(path) {
        const url = JIKAN_BASE + path;
        for (let attempt = 0; attempt <= JIKAN_MAX_RETRIES; attempt++) {
          await waitForJikanSlot();
          const r = await jikanFetchOnce(url);
          if (r.ok) return r.json;

          window.__jikanLastError = {
            path,
            status: r.status === null ? 'sem resposta (timeout/rede/bloqueio)' : r.status,
            attempt: attempt + 1,
            at: new Date().toISOString()
          };
          try {
            console.warn('[MAL Score] falha ao consultar o Jikan:', window.__jikanLastError);
          } catch (_) {}

          if (r.status === 404) return null;
          // Outros 4xx (fora o 429) não adianta repetir.
          if (r.status !== null && r.status !== 429 && r.status < 500) break;

          const retryAfter = r.res?.headers?.get('Retry-After');
          const retryAfterSeconds = parseInt(retryAfter, 10);
          const backoff = Number.isFinite(retryAfterSeconds)
            ? retryAfterSeconds * 1000
            : Math.min(2000 * Math.pow(2, attempt), 15000);
          jikanBlockedUntil = Date.now() + backoff;
        }
        throw new Error('jikan unavailable');
      }

      // Resolve com número (nota) ou null (anime sem nota / não existe).
      async function fetchMalScoreFromApi(malId) {
        // ids com prefixo "m" (ex: "m141120") são páginas de mangá/manhwa
        const isManga = String(malId).charAt(0) === 'm';
        const json = await jikanGetJson(isManga ? `/manga/${String(malId).slice(1)}` : `/anime/${malId}`);
        const score = json && json.data ? json.data.score : null;
        return (typeof score === 'number') ? score : null;
      }

      // Quantos pedidos "do usuário" (nota do pôster aberto) estão na fila.
      // Tarefas de segundo plano (nomes alternativos) esperam isso zerar.
      let jikanForegroundPending = 0;
      function requestMalScore(malId) {
        if (jikanInFlight.has(malId)) return jikanInFlight.get(malId);
        jikanForegroundPending++;
        const promise = queueMalFetch(() => fetchMalScoreFromApi(malId))
          .finally(() => {
            jikanInFlight.delete(malId);
            jikanForegroundPending--;
          });
        jikanInFlight.set(malId, promise);
        return promise;
      }

      // Busca (com cache) a nota atual do MAL e atualiza o campo na tela
      // — só se o lightbox ainda estiver mostrando esse mesmo anime
      // quando a resposta chegar (evita atualizar o card errado depois
      // que o usuário já trocou de pôster).
      function updateLiveMalScore(animeId, malId, valueEl) {
        if (!malId || !valueEl) return;
        const cached = getCachedMalScore(malId);
        if (cached) {
          valueEl.textContent = formatMalScoreText(cached.score);
          valueEl.classList.toggle('empty', cached.score == null);
        }
        const ttl = (cached && cached.score == null) ? MAL_SCORE_NULL_TTL_MS : MAL_SCORE_CACHE_TTL_MS;
        const isFresh = cached && (Date.now() - cached.ts) < ttl;
        if (isFresh) return;
        const attemptFetch = (retriesLeft) => {
          requestMalScore(malId).then(score => {
            setCachedMalScore(malId, score);
            if (!currentItem || currentItem.id !== animeId) return;
            const liveEl = lightboxMeta && lightboxMeta.querySelector('.rank-meta-value[data-field="score"]');
            if (liveEl) {
              liveEl.textContent = formatMalScoreText(score);
              liveEl.classList.toggle('empty', score == null);
            }
          }).catch(() => {
            // API fora do ar ou limite estourado: mantém a nota antiga
            // (se houver) e tenta de novo em alguns segundos, enquanto
            // o pôster continuar aberto. Esgotadas as tentativas, troca
            // o "…" por "–" em vez de ficar carregando pra sempre.
            if (retriesLeft > 0) {
              setTimeout(() => {
                if (!currentItem || currentItem.id !== animeId) return;
                attemptFetch(retriesLeft - 1);
              }, 6000);
              return;
            }
            if (!currentItem || currentItem.id !== animeId) return;
            const liveEl = lightboxMeta && lightboxMeta.querySelector('.rank-meta-value[data-field="score"]');
            if (liveEl && !getCachedMalScore(malId)) {
              liveEl.textContent = formatMalScoreText(null);
              liveEl.classList.add('empty');
              const why = window.__jikanLastError;
              if (why) liveEl.title = 'Não foi possível buscar a nota (status: ' + why.status + ')';
            }
          });
        };
        attemptFetch(1);
      }

      function loadAllMeta() {
        try {
          return JSON.parse(localStorage.getItem(META_STORAGE_KEY) || '{}');
        } catch (e) {
          return {};
        }
      }

function getMetaFor(animeId) {
        const all = loadAllMeta();
        const staticMeta = (typeof ANIME_STATIC_META !== 'undefined' && ANIME_STATIC_META[animeId]) || {};
        return { ...staticMeta, ...(all[animeId] || {}) };
      }

      // Formato opcional no info.js para animes com estúdios diferentes
      // por temporada:
      // studios: [
      //   { season: '1ª temporada', name: 'MADHOUSE' },
      //   { season: '2ª e 3ª temporadas', name: 'J.C. Staff' }
      // ]
      // Também aceita um objeto { '1ª temporada': 'MADHOUSE' }.
      // O campo antigo "studio" continua sendo usado normalmente nos
      // animes que têm um único estúdio (ou a mesma equipe em todas).
      function normalizeStudioEntries(studios) {
        if (Array.isArray(studios)) {
          return studios.map(entry => {
            if (typeof entry === 'string') {
              const [season, ...name] = entry.split(':');
              return { season: season.trim(), name: name.join(':').trim() };
            }
            return {
              season: String(entry && (entry.season || entry.label || '')).trim(),
              name: String(entry && (entry.name || entry.studio || entry.value || '')).trim()
            };
          }).filter(entry => entry.season && entry.name);
        }
        if (studios && typeof studios === 'object') {
          return Object.entries(studios)
            .map(([season, name]) => ({ season: String(season).trim(), name: String(name).trim() }))
            .filter(entry => entry.season && entry.name);
        }
        return [];
      }

      function renderMeta(animeId, isWatchingNow, malUrl, allowLiveScore) {
        if (!lightboxMeta) return;
        // Somente leitura: os valores vêm direto do rawAnimeData (studio, airedSeason, rewatch).
        // Para alterar, edite o objeto correspondente no rawAnimeData pelo VSCode.
        const metaObj = getMetaFor(animeId);

        // No "Watching Now", o campo "Rewatch" não aparece em nenhum
        // Posterlight Box. Nos demais cards, continua sendo exibido normalmente.
        let fields = isWatchingNow
          ? META_FIELDS.filter(field => field.key !== 'rewatch')
          : META_FIELDS;

        // SCORE (nota ao vivo do MAL): entra por último (Studio, Year, MAL Score)
        // quando o card permite (Watching Now / Plan to Watch) e o
        // anime tem um "malUrl" cadastrado — ver showItem.
        const malId = allowLiveScore ? extractMalId(malUrl) : null;
        if (malId) {
          fields = [...fields, SCORE_FIELD];
        }

        lightboxMeta.style.gridTemplateColumns = `repeat(${fields.length}, 1fr)`;

        // Mobile: se o estúdio é curto (ex: "8-Bit", "MAPPA"), não precisa do
        // layout com Studio em cima e dois campos embaixo — os 3 ficam lado a
        // lado, igual ao desktop. A classe só tem efeito no CSS mobile.
        const COMPACT_STUDIO_MAX_CHARS = 14;
        const compactStudioRaw = String(metaObj.studio || '').trim();
        const compactStudioParts = compactStudioRaw.split(/[\/,]/).map(s => s.trim()).filter(Boolean);
        const hasStudioList = normalizeStudioEntries(metaObj.studios).length > 0;
        const hasRewatchList = fields.some(f => f.key === 'rewatch') && normalizeStudioEntries(metaObj.rewatchs).length > 0;
        const hasSeasonList = normalizeStudioEntries(metaObj.airedSeasons).length > 0;
        // Mobile: Rewatch "grande" ganha uma linha só pra ele (igual ao Studio).
        // Studio e Rewatch grandes: uma linha pra cada. Só vale com Rewatch
        // (sem MAL Score) — o CSS usa as classes rank-meta--rewatch-wide e
        // rank-meta--studio-wide.
        const COMPACT_REWATCH_MAX_CHARS = 14;
        const hasRewatchField = fields.some(f => f.key === 'rewatch');
        const hasScoreField = fields.some(f => f.key === 'score');
        const rewatchListEntries = hasRewatchField ? normalizeStudioEntries(metaObj.rewatchs) : [];
        const rewatchPlainText = String(metaObj.rewatch || '').trim();
        const rewatchIsBig = hasRewatchField && !hasScoreField && (
          rewatchListEntries.length
            ? (rewatchListEntries.length > 1
                || `${rewatchListEntries[0].season} ${rewatchListEntries[0].name}`.length > COMPACT_REWATCH_MAX_CHARS + 2)
            : rewatchPlainText.length > COMPACT_REWATCH_MAX_CHARS
        );
        const studioIsBig = hasStudioList
          || compactStudioParts.length > 1
          || compactStudioRaw.length > COMPACT_STUDIO_MAX_CHARS;
        const useCompactMeta = fields.length <= 3
          && !rewatchIsBig
          && !hasStudioList
          && !hasRewatchList
          && !hasSeasonList
          && compactStudioParts.length <= 1
          && compactStudioRaw.length <= COMPACT_STUDIO_MAX_CHARS;

        const fieldsHtml = fields.map(field => {
          if (field.key === 'score') {
            const cached = getCachedMalScore(malId);
            const initialText = cached ? formatMalScoreText(cached.score) : '…';
            return `
            <div class="rank-meta-item rank-meta-item--score">
              <span class="rank-meta-label">${field.label}</span>
              <a class="rank-meta-value rank-meta-value--score" data-field="score" href="${escapeHtml(malUrl)}" target="_blank" rel="noopener">${initialText}</a>
            </div>`;
          }
          let rawValue = metaObj[field.key] || '';
          const isEmpty = !rawValue;
          const studioEntries = field.key === 'studio' ? normalizeStudioEntries(metaObj.studios) : [];
          if (studioEntries.length) {
            return `
              <div class="rank-meta-item rank-meta-item--studio rank-meta-item--studios">
                <span class="rank-meta-label">Studios</span>
                <span class="rank-meta-value rank-meta-studio-list" data-field="studio">
                  ${studioEntries.map(entry => `
                    <span class="rank-meta-studio-row">
                      <span class="rank-meta-studio-season">${escapeHtml(entry.season).replace(/\b([IVXLCDM]+)\b/g, '<span class="rank-mal-roman">$1</span>')}</span>
                      <span class="rank-meta-studio-name">${escapeHtml(entry.name)}</span>
                    </span>`).join('')}
                </span>
              </div>`;
          }
          // "rewatchs" (opcional no info.js) segue o mesmo formato de "studios":
          // rewatchs: [ { season: 'S1', name: 'One time' }, { season: 'S2', name: 'Two times' } ]
          const rewatchEntries = field.key === 'rewatch' ? normalizeStudioEntries(metaObj.rewatchs) : [];
          if (rewatchEntries.length) {
            return `
              <div class="rank-meta-item rank-meta-item--rewatch rank-meta-item--studios">
                <span class="rank-meta-label">Rewatch</span>
                <span class="rank-meta-value rank-meta-studio-list" data-field="rewatch">
                  ${rewatchEntries.map(entry => `
                    <span class="rank-meta-studio-row">
                      <span class="rank-meta-studio-season">${escapeHtml(entry.season).replace(/\b([IVXLCDM]+)\b/g, '<span class="rank-mal-roman">$1</span>')}</span>
                      <span class="rank-meta-studio-name">${escapeHtml(entry.name)}</span>
                    </span>`).join('')}
                </span>
              </div>`;
          }
          // "airedSeasons" (opcional no info.js) segue o mesmo formato de "studios":
          // airedSeasons: [ { season: 'S1', name: '2022' }, { season: 'S2', name: '2026' } ]
          const seasonEntries = field.key === 'season' ? normalizeStudioEntries(metaObj.airedSeasons) : [];
          if (seasonEntries.length) {
            return `
              <div class="rank-meta-item rank-meta-item--season rank-meta-item--studios">
                <span class="rank-meta-label">${field.label}</span>
                <span class="rank-meta-value rank-meta-studio-list" data-field="season">
                  ${seasonEntries.map(entry => `
                    <span class="rank-meta-studio-row">
                      <span class="rank-meta-studio-season">${escapeHtml(entry.season).replace(/\b([IVXLCDM]+)\b/g, '<span class="rank-mal-roman">$1</span>')}</span>
                      <span class="rank-meta-studio-name">${escapeHtml(entry.name)}</span>
                    </span>`).join('')}
                </span>
              </div>`;
          }
          // O "!" no final de "season" é só um marcador interno e não deve
          // aparecer pro usuário no campo de Lançamento.
          if (field.key === 'season') {
            rawValue = rawValue.replace(/!$/, '');
            // Lançamentos ainda em exibição (ex: "1999-?", "2023-?") mostram
            // só o ano de início ("1999", "2023") — sem o "-?". Intervalos já
            // fechados (ex: "2006-2008") continuam aparecendo por completo.
            rawValue = rawValue.replace(/-\?$/, '');
          }
          // Quando há mais de um estúdio (ex: "Wit Studio/MAPPA" ou "PB
          // Animation, LAN Studio, ..."), a lista pode vir separada por
          // "/" ou por vírgula na origem — por isso quebramos por ambos
          // pra sempre extrair os nomes individuais. A partir daí, o
          // separador de exibição segue uma regra fixa: 2 estúdios usam
          // " and " (ex: "Studio 1 and Studio 2"); 3 ou mais usam vírgula
          // e "and" antes do último (ex: "Studio 1, Studio 2 and Studio 3").
          const studioParts = field.key === 'studio'
            ? rawValue.split(/[\/,]/).map(s => s.trim()).filter(Boolean)
            : [];
          const isMultiStudio = field.key === 'studio' && studioParts.length > 1;
          const studioSeparator = studioParts.length >= 3 ? ', ' : ' and\u00A0';
          const displayValueHtml = isMultiStudio
            ? (studioParts.length >= 3
                ? studioParts.slice(0, -1).map(s => escapeHtml(s)).join(studioSeparator) + ' and ' + escapeHtml(studioParts[studioParts.length - 1])
                : studioParts.map(s => escapeHtml(s)).join(studioSeparator))
            : escapeHtml(rawValue);
          const labelText = isMultiStudio ? field.label + 's' : field.label;
          const clampClass = (field.key === 'studio' || field.key === 'rewatch') ? ' rank-meta-value--clamp' : '';
          return `
            <div class="rank-meta-item rank-meta-item--${field.key}">
              <span class="rank-meta-label">${labelText}</span>
              <span class="rank-meta-value${isEmpty ? ' empty' : ''}${clampClass}"
                    data-field="${field.key}">${isEmpty ? escapeHtml(field.placeholder) : displayValueHtml}</span>
            </div>`;
        }).join('');

        studioSeparatorResizeObserver?.disconnect();
        lightboxMeta.innerHTML = fieldsHtml;
        lightboxMeta.classList.toggle('rank-meta--compact', useCompactMeta);
        lightboxMeta.classList.toggle('rank-meta--rewatch-wide', !useCompactMeta && rewatchIsBig);
        lightboxMeta.classList.toggle('rank-meta--studio-wide', !useCompactMeta && rewatchIsBig && studioIsBig);
        lightboxMeta.classList.remove('is-meta-expanded');
        lightboxMeta.querySelectorAll('.rank-meta-studio-list').forEach(list => {
          studioSeparatorResizeObserver?.observe(list);
          requestAnimationFrame(() => updateStudioSeparators(list));
        });

        if (malId) {
          const scoreEl = lightboxMeta.querySelector('.rank-meta-value[data-field="score"]');
          updateLiveMalScore(animeId, malId, scoreEl);
        }
      }

      // ── Upcoming Animes: Source / MAL Score / Studio / Year ──
      // Dados vêm do rawUpcomingAnimeData (info.js):
      //   source: "Manhwa", studios: [{ name, url }], airedSeason: "TBA", malUrl
      function renderUpcomingMeta(animeId, malUrl) {
        if (!lightboxMeta) return;
        const anime = upcomingAnimeData.find(a => a.id === animeId) || {};

        // "studios" aceita [{ name, url }]; "studio" aceita texto simples
        // ("Studio Jemi, breccia") e é separado por vírgula ou "/".
        const studios = (Array.isArray(anime.studios) ? anime.studios
          : (anime.studio ? String(anime.studio).split(/[\/,]/).map(x => x.trim()).filter(Boolean) : []))
          .map(entry => (typeof entry === 'string' ? { name: entry } : entry))
          .filter(entry => entry && entry.name);
        const studioHtml = studios.map(entry => entry.url
          ? `<a href="${escapeHtml(entry.url)}" target="_blank" rel="noopener">${escapeHtml(entry.name)}</a>`
          : escapeHtml(entry.name));
        const studioText = studioHtml.length >= 3
          ? studioHtml.slice(0, -1).join(', ') + ' and ' + studioHtml[studioHtml.length - 1]
          : studioHtml.join(' and ');

        // Aceita link de anime OU da obra original (mangá/manhwa), que é
        // o que existe no MAL antes do anime sair.
        const mangaMatch = String(malUrl || '').match(/myanimelist\.net\/manga\/(\d+)/i);
        const malId = extractMalId(malUrl) || (mangaMatch ? 'm' + mangaMatch[1] : null);
        const sourceText = String(anime.source || '').trim();
        const cached = malId ? getCachedMalScore(malId) : null;
        const scoreText = cached ? formatMalScoreText(cached.score) : (malId ? '…' : '–');
        const scoreInner = malId
          ? `<a class="rank-meta-value rank-meta-value--score${cached && cached.score == null ? ' empty' : ''}" data-field="score" href="${escapeHtml(malUrl)}" target="_blank" rel="noopener">${scoreText}</a>`
          : `<span class="rank-meta-value rank-meta-value--score empty" data-field="score">–</span>`;

        const item = (cls, label, inner) => `
          <div class="rank-meta-item rank-meta-item--${cls}">
            <span class="rank-meta-label">${label}</span>
            ${inner}
          </div>`;

        // Studio usa as mesmas classes do Studio normal (--studio + --clamp),
        // então o clique para expandir/retrair funciona igual.
        const fieldsHtml = [
          item('studio rank-meta-item--upcoming-studio', studios.length > 1 ? 'Studios' : 'Studio', `<span class="rank-meta-value rank-meta-value--clamp${studios.length ? '' : ' empty'}" data-field="studio">${studioText || '–'}</span>`),
          item('source', 'Source', `<span class="rank-meta-value${sourceText ? '' : ' empty'}" data-field="source">${sourceText ? escapeHtml(sourceText) : '–'}</span>`),
          item('score', 'MAL Score', scoreInner)
        ].join('');

        studioSeparatorResizeObserver?.disconnect();
        lightboxMeta.style.gridTemplateColumns = 'repeat(3, 1fr)';
        lightboxMeta.innerHTML = fieldsHtml;
        lightboxMeta.classList.remove('rank-meta--compact', 'rank-meta--rewatch-wide', 'rank-meta--studio-wide', 'is-meta-expanded');

        if (malId) {
          const scoreEl = lightboxMeta.querySelector('.rank-meta-value[data-field="score"]');
          updateLiveMalScore(animeId, malId, scoreEl);
        }
      }

      // ── Notas do MyAnimeList (por temporada) ──
      // Só aparece nos cards do "All Animes" (animeData) e somente quando o
      // item tiver um array "mal" preenchido, ex:
      //   mal: [ { label: "1ª temporada", episodes: 25, note: 8.42 }, ... ]
      // Basta editar o objeto correspondente lá no rawAnimeData.
      // Ícone de link externo (mesmo usado no botão do MyAnimeList),
      // reaproveitado nos botões do Anime-Planet e Crunchyroll.
      const EXTERNAL_LINK_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><path d="M15 3h6v6"></path><path d="M10 14 21 3"></path></svg>`;

      // Ícone (•••) do botão que revela Crunchyroll/MyAnimeList escondidos
      // atrás do Anime-Planet — ver ".watch-now-toggle"/".watch-now-extra".
      const WATCH_NOW_TOGGLE_ICON_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"></path></svg>`;

      // Link para a sua lista pessoal no MyAnimeList. Usado no logo do MAL
      // dentro do lightbox do "All Animes" — só é clicável no PC (ver CSS
      // ".rank-mal > .rank-mal-label--mal", regra @media min-width:761px);
      // no mobile o logo continua sendo só um ícone, sem ação.
      // Base da URL da sua lista pessoal no MyAnimeList. Cada card do
      // lightbox do "All Animes" usa essa base + o título do anime (via
      // "?s=") pra abrir a lista já filtrada por aquele anime específico.
      const MAL_PROFILE_LIST_BASE_URL = 'https://myanimelist.net/animelist/ptbr';

      function buildMalProfileSearchUrl(item) {
        if (!item) return MAL_PROFILE_LIST_BASE_URL;
        // "malSearch" é um termo de busca escrito à mão pra casos em que
        // o título completo (ou a parte antes dos ":") não bate direito
        // com o nome que aparece na sua lista do MAL — ex: "Re:ZERO"
        // (o ":" vem colado, sem espaço, então cortar nele vira só "Re")
        // ou "Danmachi" (que na sua lista aparece como "Is It Wrong...").
        // Quando não houver "malSearch", cai no padrão: usa a parte antes
        // de ": " (dois pontos seguido de espaço) — só corta aí porque
        // ":" colado numa palavra (tipo "Re:ZERO") normalmente é parte
        // do próprio nome, não um separador de subtítulo.
        if (item.malSearch) return `${MAL_PROFILE_LIST_BASE_URL}?s=${encodeURIComponent(item.malSearch)}&order=-14`;
        const title = item.title || '';
        const colonSplitIndex = title.indexOf(': ');
        const shortTitle = colonSplitIndex !== -1 ? title.slice(0, colonSplitIndex) : title;
        return `${MAL_PROFILE_LIST_BASE_URL}?s=${encodeURIComponent(shortTitle)}&order=-14`;
      }

      function buildAnimePlanetButtonHtml(url) {
        if (!url) return '';
        return `
          <a class="rank-mal-label rank-mal-label--anime-planet" href="${url}" target="_blank" rel="noopener">
            <span class="watch-now-more-info-text">LINKS ABOUT</span>
            <img class="anime-planet-btn-logo" src="assets/logos/anime-planet.webp" alt="Anime-Planet" loading="lazy" decoding="async">
            ${EXTERNAL_LINK_ICON_SVG}
          </a>`;
      }

      function buildCrunchyrollButtonHtml(url) {
        if (!url) return '';
        // Link normal do Crunchyroll: se o app estiver instalado no
        // celular, o próprio sistema (universal link / app link) abre
        // ele direto no app; sem o app, cai no site normalmente.
        // Quando o link é do YouTube (ex.: Golden Boy, que não tem no
        // Crunchyroll), troca a logo pra do YouTube.
        const isYoutube = /youtube\.com|youtu\.be/i.test(url);
        const logoSrc = isYoutube ? 'assets/logos/youtube.webp' : 'assets/logos/crunchyroll.webp';
        const logoAlt = isYoutube ? 'YouTube' : 'Crunchyroll';
        const logoClass = isYoutube ? 'crunchyroll-btn-logo crunchyroll-btn-logo--youtube' : 'crunchyroll-btn-logo';
        return `
          <a class="rank-mal-label rank-mal-label--crunchyroll" href="${url}" target="_blank" rel="noopener">
            <img class="${logoClass}" src="${logoSrc}" alt="${logoAlt}" loading="lazy" decoding="async">
            ${EXTERNAL_LINK_ICON_SVG}
          </a>`;
      }

      function buildNetflixButtonHtml(url) {
        if (!url) return '';
        return `
          <a class="rank-mal-label rank-mal-label--netflix" href="${url}" target="_blank" rel="noopener">
            <img class="netflix-btn-logo" src="assets/logos/netflix.webp" alt="Netflix" loading="lazy" decoding="async">
            ${EXTERNAL_LINK_ICON_SVG}
          </a>`;
      }

      function buildWatchNowMalButtonHtml(url) {
        if (!url) return '';
        return `
          <a class="rank-mal-label rank-mal-label--mal" href="${url}" target="_blank" rel="noopener">
            <img class="mal-btn-logo" src="assets/logos/myanimelist.webp" alt="MyAnimeList" loading="lazy" decoding="async">
            ${EXTERNAL_LINK_ICON_SVG}
          </a>`;
      }

      // Botão "LINKS ABOUT" do MyAnimeList usado no lightbox do "All
      // Animes" (myranks), acima das notas/temporadas — visual IDÊNTICO
      // ao botão "LINKS ABOUT" do Anime-Planet usado no Watching Now/
      // Plan to Watch (mesma marcação: texto "LINKS ABOUT" + logo +
      // ícone de link externo dentro de ".watch-now-links"), só que
      // aponta pra sua lista pessoal no MyAnimeList em vez do
      // Anime-Planet. Ver CSS ".rank-mal-label--links-about".
// Monta as linhas de "1ª temporada", "2ª temporada" etc. (sem nota)
      // pra um anime do Watching Now que ainda não tem entrada no Global
      // Ranking, reaproveitando os mesmos campos já usados na barra de
      // progresso (seasons/movieSeasons/movieDurations/cours) — ver
      // buildAnimeItemHtml, mais abaixo, onde esses campos também viram
      // os marcadores de temporada/filme/cour da barra.
      function buildWatchingSeasonEntries(watchItem) {
        if (!watchItem || !Array.isArray(watchItem.seasons) || !watchItem.seasons.length) return null;
        const movieIdxSet = new Set(Array.isArray(watchItem.movieSeasons) ? watchItem.movieSeasons : []);
        const courRomanNumerals = ['I', 'II', 'III', 'IV', 'V'];
        // Total de temporadas "de verdade" (exclui os índices que são
        // filme). Quando só existe UMA, o label vira "1 temporada" em vez
        // de "1ª temporada" — o ordinal só faz sentido quando há mais de
        // uma temporada pra numerar/diferenciar.
        const totalSeasons = watchItem.seasons.reduce(
          (count, _epCount, idx) => count + (movieIdxSet.has(idx) ? 0 : 1),
          0
        );
        let seasonNum = 0;
        const entries = [];
        watchItem.seasons.forEach((epCount, idx) => {
          if (movieIdxSet.has(idx)) {
            const duration = watchItem.movieDurations && watchItem.movieDurations[idx];
            // "movieLabels" (opcional): permite dar um nome específico ao
            // filme (ex: "Movie 5: The Dumpster Battle", "Movie: Legend of
            // Crimson") em vez do genérico "Filme". Usado quando o filme
            // tem um subtítulo próprio que vale a pena mostrar.
            const movieLabel = (watchItem.movieLabels && watchItem.movieLabels[idx]) || 'Filme';
            entries.push({ label: movieLabel, episodes: duration || epCount, noRating: true });
            return;
          }
          seasonNum++;
          const seasonWord = totalSeasons === 1 ? `${seasonNum} temporada` : `${seasonNum}ª temporada`;
          // Quando só existe UMA temporada ("1 temporada", sem ordinal),
          // trata a linha como "unwatched" (nome/episódios riscados,
          // nota "-/-") em vez de "noRating" — igual a uma temporada
          // anunciada/ainda não assistida, já que não há temporadas
          // anteriores já avaliadas pra "ancorar" essa linha como em
          // progresso. "allUnwatched" (opcional no watchItem) força esse
          // mesmo tratamento em TODAS as temporadas, mesmo quando há mais
          // de uma (ex: Mob Psycho 100).
          const singleSeasonFlag = (totalSeasons === 1 || watchItem.allUnwatched) ? { unwatched: true } : { noRating: true };
          const courSplit = Array.isArray(watchItem.cours) ? watchItem.cours[idx] : null;
          if (Array.isArray(courSplit) && courSplit.length > 1) {
            courSplit.forEach((courEpCount, cIdx) => {
              const courLabel = courRomanNumerals[cIdx] || String(cIdx + 1);
              entries.push({ label: `${seasonWord} ${courLabel}`, episodes: courEpCount, ...singleSeasonFlag });
            });
          } else {
            entries.push({ label: seasonWord, episodes: epCount, ...singleSeasonFlag });
          }
        });
        return entries;
      }

      // Monta, na MESMA ordem/granularidade usada acima (temporada por
      // temporada, respeitando "cours" e filmes intercalados), o total
      // ACUMULADO de episódios até o fim de cada linha. Isso permite
      // comparar com o progresso atual (barra +/- do Watching Now) e
      // decidir se aquela linha já foi "alcançada" pelo progresso —
      // usado logo abaixo pra tirar o "unwatched" dinamicamente conforme
      // o usuário avança na barra.
      function computeWatchingEntryBoundaries(watchItem) {
        if (!watchItem || !Array.isArray(watchItem.seasons) || !watchItem.seasons.length) return null;
        const movieIdxSet = new Set(Array.isArray(watchItem.movieSeasons) ? watchItem.movieSeasons : []);
        const boundaries = [];
        let acc = 0;
        watchItem.seasons.forEach((epCount, idx) => {
          if (movieIdxSet.has(idx)) {
            acc += epCount;
            boundaries.push(acc);
            return;
          }
          const courSplit = Array.isArray(watchItem.cours) ? watchItem.cours[idx] : null;
          if (Array.isArray(courSplit) && courSplit.length > 1) {
            courSplit.forEach(courEpCount => {
              acc += courEpCount;
              boundaries.push(acc);
            });
          } else {
            acc += epCount;
            boundaries.push(acc);
          }
        });
        return boundaries;
      }

      // Guarda se a seta do "watch now" (Crunchyroll/MyAnimeList) está
      // aberta, pra manter esse estado quando o usuário navega pro
      // próximo/anterior pôster do lightbox (renderMalScores é chamado de
      // novo a cada troca de item e, sem isso, sempre voltaria fechada).
      let watchNowExtraOpen = false;

      function renderMalScores(animeId, isWatchingNow, animePlanetUrl, crunchyrollUrl, watchNowMalUrl, netflixUrl, isPlanToWatch = false) {
        if (!lightboxMal) return;

        lightboxMal.classList.remove('all-unwatched');

        // Limpa a cópia embaixo da imagem a cada render; quem preenche
        // de novo (quando houver) é o final desta função — ver
        // "lightboxMediaWatchNow" mais abaixo.
        if (lightboxMediaWatchNow) lightboxMediaWatchNow.innerHTML = '';

        // Precisa do "item" (entrada do anime no Global Ranking) já
        // aqui em cima porque, fora do "Watching Now"/"Plan to Watch"
        // (myranks), o botão "LINKS ABOUT" usa a URL da lista pessoal
        // no MyAnimeList (buildMalProfileSearchUrl), que depende dele —
        // e esse botão agora entra no MESMO fluxo de botões (cópia
        // embaixo da imagem/acima do Studio) usado pelo Watching Now.
        const animeTitleForId = (typeof ANIME_TITLE_BY_ID !== 'undefined') ? ANIME_TITLE_BY_ID[animeId] : undefined;
        // Plan to Watch pode ter o mesmo anime também cadastrado no
        // rawAnimeData (ex.: um item movido de lista ou compartilhando
        // o mesmo ID). Nesse modo, a fonte do bloco de temporadas deve
        // ser SEMPRE o próprio rawPlanToWatchData; caso contrário, as
        // notas já dadas no My Ranks poderiam aparecer por engano.
        const planItem = isPlanToWatch && typeof planToWatchData !== 'undefined'
          ? planToWatchData.find(a => a.id === animeId)
          : null;
        const item = planItem || ((typeof animeData !== 'undefined')
          ? animeData.find(a => a.id === animeId || (isWatchingNow && !isPlanToWatch && animeTitleForId && a.title === animeTitleForId))
          : null);

        // Botões do Anime-Planet, Crunchyroll e MyAnimeList (sempre que
        // houver link) e, só em telas mobile (via CSS), também um botão
        // "Watch Now" que tenta abrir o anime direto no app do
        // Crunchyroll, quando existir link. Só aparecem nos cards do
        // "Watching Now"/"Plan to Watch".
        // Só o botão do Anime-Planet fica visível de cara; Crunchyroll e
        // MyAnimeList (quando existirem) ficam escondidos atrás da seta
        // e só aparecem com uma animação de expansão ao lado quando ela é
        // clicada — ver CSS ".watch-now-toggle"/".watch-now-extra" e o
        // listener delegado em "lightboxMal" (mais abaixo no JS).
        // Importante: no HTML, ".watch-now-extra" fica ANTES da seta (e
        // não depois). Como ela nasce com largura 0, a seta some coladinha
        // no Anime-Planet; quando abre, o crescimento da largura empurra a
        // seta pra direita até ela ficar do lado do MyAnimeList.
        //
        // Fora do "Watching Now"/"Plan to Watch" (ou seja, no myranks/
        // "All Animes"), não existem Anime-Planet/Crunchyroll/Netflix —
        // só o botão "LINKS ABOUT" do MyAnimeList, levando pra sua
        // lista pessoal (mesmo visual do "LINKS ABOUT" do Anime-Planet).
        const allWatchNowBtnsHtml = isWatchingNow
          ? [
              buildAnimePlanetButtonHtml(animePlanetUrl),
              buildCrunchyrollButtonHtml(crunchyrollUrl),
              buildNetflixButtonHtml(netflixUrl),
              buildWatchNowMalButtonHtml(watchNowMalUrl),
            ].filter(Boolean)
          : [];
        let watchNowButtonsHtml = '';
        if (allWatchNowBtnsHtml.length) {
          const [firstWatchNowBtnHtml, ...restWatchNowBtnsHtml] = allWatchNowBtnsHtml;
          // As setas agora aparecem sempre (mesmo quando só existe o
          // Anime-Planet, sem Crunchyroll/MyAnimeList pra revelar) — é só
          // decoração/consistência visual. Quando não há "extra" pra
          // mostrar, ".watch-now-extra" nem é criado, então o clique na
          // seta só alterna a classe "open" sem efeito visual nenhum, e o
          // clique no texto "ABOUT" continua navegando direto pro
          // Anime-Planet normalmente (ver "hasExtraToReveal" em
          // handleWatchNowAreaClick, que checa ".watch-now-extra" e não
          // mais a seta em si).
          const watchNowToggleHtml = `<button type="button" class="watch-now-toggle" aria-label="Mostrar mais opções" aria-expanded="${watchNowExtraOpen ? 'true' : 'false'}">${WATCH_NOW_TOGGLE_ICON_SVG}</button>`;
          const watchNowToggleLeftHtml = `<button type="button" class="watch-now-toggle watch-now-toggle--left" aria-label="Mostrar mais opções" aria-expanded="${watchNowExtraOpen ? 'true' : 'false'}">${WATCH_NOW_TOGGLE_ICON_SVG}</button>`;
          const watchNowExtraHtml = restWatchNowBtnsHtml.length
            ? `<span class="watch-now-extra">${restWatchNowBtnsHtml.join('')}</span>`
            : '';
          watchNowButtonsHtml = `${watchNowToggleLeftHtml}${firstWatchNowBtnHtml}${watchNowExtraHtml}${watchNowToggleHtml}`;
        }
        // Se a seta já estava aberta (ex: usuário abriu e foi pro próximo
        // pôster), a "open" precisa vir junto no próprio HTML gerado —
        // não dá pra confiar só na classe do container antigo, já que ele
        // é recriado do zero a cada render.
        const watchNowLinksHtml = watchNowButtonsHtml
          ? `<div class="watch-now-links${watchNowExtraOpen ? ' open' : ''}">${watchNowButtonsHtml}</div>`
          : '';

        // Cópia dos mesmos botões pra ficar embaixo da imagem — só
        // aparece no desktop (CSS esconde essa cópia no mobile e esconde
        // a de dentro do painel no desktop; ver ".poster-lightbox-media-
        // watchnow" e ".rank-mal .watch-now-links").
        if (lightboxMediaWatchNow) lightboxMediaWatchNow.innerHTML = watchNowLinksHtml;
        // Cópia extra usada no mobile (ver grid-area "moreinfo" no CSS).
        // No desktop essa cópia fica escondida, pois LINKS ABOUT aparece
        // diretamente embaixo da imagem pelo "lightboxMediaWatchNow".
        if (lightboxMoreInfo) lightboxMoreInfo.innerHTML = watchNowLinksHtml;

        // No "Watching Now", as notas por temporada (bloco abaixo) só
        // aparecem quando esse mesmo anime também tiver uma entrada na
        // lista principal (animeData / "All Animes") com um array "mal"
        // preenchido — ex: Mushoku Tensei, Re:Zero e Grand Blue, cujas
        // temporadas anteriores já foram assistidas e avaliadas lá. A
        // temporada em exibição agora entra nesse mesmo array marcada
        // como "unwatched: true" (ver rawAnimeData). Quando o anime só
        // existe no "Watching Now" (ex: Konosuba), não há notas: mostra
        // só os botões acima.
        let entries = item && Array.isArray(item.mal) ? item.mal : null;

        // Watching Now: se a própria entrada do rawWatchingData tiver um
        // "mal" preenchido, ele manda — tanto sobre o "mal" do All Animes
        // quanto sobre o padrão montado a partir de "seasons" (fallback
        // mais abaixo). O "seasons" continua sendo usado só pra barra de
        // progresso.
        let usingWatchingMal = false;
        if (isWatchingNow && !isPlanToWatch && typeof watchingData !== 'undefined') {
          const ownWatchItem = watchingData.find(a => a.id === animeId);
          if (ownWatchItem && Array.isArray(ownWatchItem.mal) && ownWatchItem.mal.length) {
            entries = ownWatchItem.mal;
            usingWatchingMal = true;
          }
        }

        // No rawPlanToWatchData, o campo "mal" usa exatamente o mesmo
        // formato do rawAnimeData, mas o site força TODAS as entradas
        // para "unwatched". Assim não é necessário repetir
        // `unwatched: true` em cada temporada/filme e qualquer `note`
        // colocada por acidente é ignorada neste modo.
        if (isPlanToWatch && entries && entries.length) {
          entries = entries.map(entry => {
            if (!entry || isMalDividerEntry(entry)) return entry;
            const { note, noRating, unwatched, ...rest } = entry;
            return { ...rest, unwatched: true };
          });
        }

        // Fallback: quando o anime do "Watching Now" NÃO tiver uma entrada
        // correspondente no Global Ranking (animeData) — ex: My Teen
        // Romantic Comedy SNAFU, que só existe aqui no Watching Now —
        // ainda assim monta as linhas de "1ª temporada", "2ª temporada"
        // etc. a partir do próprio campo "seasons" (o mesmo usado na
        // barra de progresso), só que sem nota (já que nunca foi avaliado
        // lá no Global Ranking). Assim TODO anime do Watching Now passa a
        // mostrar a divisão de temporadas/episódios, não só os que também
        // estão no Global Ranking.
        if ((!entries || !entries.length) && isWatchingNow && !isPlanToWatch && typeof watchingData !== 'undefined') {
          const watchItem = watchingData.find(a => a.id === animeId);
          const builtEntries = buildWatchingSeasonEntries(watchItem);
          if (builtEntries && builtEntries.length) entries = builtEntries;
        }

        if (!entries || !entries.length) {
          lightboxMal.innerHTML = '';
          return;
        }

        // ── Sincroniza o "unwatched" com o progresso atual ──
        // No Watching Now, cada linha ("1ª temporada", "2ª temporada I"
        // etc.) corresponde a um trecho de episódios dentro do total
        // acumulado (mesma lógica da barra +/- do card). O progresso
        // atual (base + override, igual usado na própria barra) manda:
        // uma linha só aparece com nota/"assistida" quando o progresso
        // já alcançou o FIM daquele trecho. Enquanto não alcança, a
        // linha vira "unwatched" — mesmo que já tenha uma nota salva de
        // antes (ex: um rewatch que ainda começou do episódio 0 não deve
        // mostrar as notas antigas como se já tivesse revisto tudo de
        // novo). Assim que o progresso passa daquele trecho, a nota
        // antiga volta a aparecer normalmente (ou "-/-" se nunca teve
        // nota).
        if (isWatchingNow && !isPlanToWatch && typeof watchingData !== 'undefined') {
          const watchItem = watchingData.find(a => a.id === animeId);
          // Rewatch ("(rw)" no info — já convertido em .rewatch-icon por normalizeTilde — ou "rewatch: true"): o anime já foi visto
          // e avaliado, então as notas ficam sempre visíveis, sem depender
          // do progresso da barra +/-.
          const isRewatchItem = !!watchItem && (watchItem.rewatch === true || /^\s*(?:\(\s*rw\s*\)|<span[^>]*rewatch-icon)/i.test(String(watchItem.info || '')));
          if (watchItem && !isRewatchItem) {
            const baseProgress = parseWatchProgress(watchItem);
            const baseCur = baseProgress ? baseProgress.cur : 0;
            const override = getWatchProgressOverride(animeId);
            const cur = override !== null ? override : baseCur;
            // Quando o "mal" vem do próprio Watching Now, os limites saem
            // dele: soma acumulada só das linhas com nº de episódios
            // (Specials/Movies com duração tipo "48m" ficam sem limite e
            // não mudam com o progresso).
            let boundaries;
            if (usingWatchingMal) {
              let acc = 0;
              boundaries = entries.filter(entry => !isMalDividerEntry(entry)).map(entry => {
                if (typeof entry.episodes !== 'number') return null;
                acc += entry.episodes;
                return acc;
              });
            } else {
              boundaries = computeWatchingEntryBoundaries(watchItem);
            }
            const nonSpacerCount = entries.filter(entry => !isMalDividerEntry(entry)).length;
            if (boundaries && boundaries.length === nonSpacerCount && Number.isFinite(cur)) {
              let bIdx = 0;
              entries = entries.map(entry => {
                if (isMalDividerEntry(entry)) return entry;
                const boundary = boundaries[bIdx++];
                if (boundary === null) return entry;
                const reached = cur >= boundary;
                if (!reached) {
                  // Progresso ainda não chegou até aqui: força
                  // "unwatched", escondendo qualquer nota antiga.
                  const { note, noRating, ...rest } = entry;
                  return { ...rest, unwatched: true };
                }
                if (entry.unwatched) {
                  // Progresso já passou desse trecho, mas nunca teve
                  // nota: vira "sem nota ainda" (-/-, sem risco) em vez
                  // de "unwatched" (nome/nota riscados, vermelho).
                  const { unwatched, ...rest } = entry;
                  return { ...rest, noRating: true };
                }

                return entry;
              });
            }
          }
        }

        const ratedEntries = entries.filter(entry => !isMalDividerEntry(entry));
        lightboxMal.classList.toggle(
          'all-unwatched',
          ratedEntries.length > 0 && ratedEntries.every(entry => entry.unwatched)
        );

        const MAL_NAME_ARROW_SVG = `<svg class="rank-mal-name-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg>`;

        const rowEntries = entries.map(entry => {
          // Só texto (sem "spacer"): mostra o título numa linha própria,
          // sem o espaço de divisor e sem quebrar o grupo de alinhamento.
          // margin-top/bottom (inline) equilibram o respiro: menos em cima,
          // mais embaixo, pro título ficar no meio entre a linha anterior
          // e a seguinte. Ajuste esses dois valores se quiser mais/menos.
          if (!entry.spacer && isMalDividerEntry(entry)) {
            const titleOnly = entry.text.trim();
            return {
              alignable: false,
              html: `
            <div class="rank-mal-row rank-mal-row-break rank-mal-title-only" style="margin-top: -8px; margin-bottom: 7px;">
              <span class="rank-mal-spacer-title${entry.watched === true ? ' watched' : ''}" style="color: ${entry.watched === true ? 'var(--text)' : 'rgba(255,255,255,0.25)'} !important;">${escapeHtml(titleOnly)}</span>
            </div>`
            };
          }
          if (entry.spacer) {
            const spacerTitle = typeof entry.text === 'string'
              ? entry.text.trim()
              : (typeof entry.label === 'string' ? entry.label.trim() : '');
            return {
              alignable: false,
              // O spacer também separa os grupos de colunas. Sem isso,
              // uma temporada anterior pode herdar a largura do nome
              // exibido depois do divisor (ex.: "Hunter x Hunter (1999)").
              groupBreak: true,
              html: `
            <div class="rank-mal-row rank-mal-row-break">
              <span class="rank-mal-spacer${spacerTitle ? ' rank-mal-spacer--with-title' : ''}">${spacerTitle ? `<span class="rank-mal-spacer-title${entry.watched === true ? ' watched' : ''}" style="color: ${entry.watched === true ? 'var(--text)' : 'rgba(255,255,255,0.25)'} !important;">${escapeHtml(spacerTitle)}</span>` : ''}</span>
            </div>`
            };
          }
          const seasonLabelInner = escapeHtml(entry.label || '')
            .replace(/\b([IVXLCDM]+)\b/g, '<span class="rank-mal-roman">$1</span>')
            .replace(/(\d+)ª/g, '<span class="rank-mal-ord">$1<span class="rank-mal-ord-mark">ª</span></span>')
            .replace(/\btemporada\b/g, '<span class="rank-mal-word">temporada</span>')
            // Labels podem ter um "\n" manual (ver dados do anime) pra
            // forçar a quebra de linha num ponto específico do nome, em
            // vez de deixar o navegador decidir onde quebrar.
            .replace(/\n/g, '<br class="rank-mal-linebreak">');
          // "malName" (opcional, por temporada): nome real/oficial dessa
          // temporada no MyAnimeList (ex: "Code Geass: Lelouch of the
          // Rebellion R2"), diferente do label curto ("2ª temporada")
          // usado no card. Quando presente, uma setinha aparece do lado
          // do label e, ao clicar, revela esse nome numa linha abaixo
          // (ver ".rank-mal-realname-row"/handleWatchNowAreaClick).
          // Também vale no Watching Now: assim a seta do logo do MAL
          // consegue abrir os nomes oficiais das temporadas ali.
          const malName = typeof entry.malName === 'string' ? entry.malName.trim() : '';
          const hasMalName = !!malName;
          const seasonLabel = hasMalName
            ? `<span class="rank-mal-season--toggleable" role="button" tabindex="0" aria-expanded="false" aria-label="Mostrar nome real da temporada no MyAnimeList">${seasonLabelInner}</span>`
            : seasonLabelInner;
          const realnameRowHtml = hasMalName
            ? `
            <div class="rank-mal-row rank-mal-row-break rank-mal-realname-row">
              <span class="rank-mal-realname">${escapeHtml(malName)}</span>
            </div>`
            : '';
          const isNumericEpisodes = typeof entry.episodes === 'number';
          // Só entra no grupo de alinhamento quando, além de numérico, o
          // label é "limpo" (sem ":" dentro dele). Labels com ":" no meio
          // (filmes, especiais, ou algo tipo "4ª temporada III: The Final
          // Chapters") tendem a ser bem mais longos e, se entrassem no
          // grupo, esticariam a coluna e desalinhariam as demais linhas.
          const isAlignable = isNumericEpisodes
            && !String(entry.label || '').includes(':');
          const epPart = (entry.episodes != null && entry.episodes !== '')
            ? (isNumericEpisodes
                ? `: ${escapeHtml(String(entry.episodes))} episódios`
                : `: ${escapeHtml(String(entry.episodes))}`)
            : '';
          const hasNote = entry.note != null && entry.note !== '';
          const isUnwatched = !!entry.unwatched;
          // "noRating": usado nas linhas geradas automaticamente pro
          // Watching Now (anime sem entrada no Global Ranking) — mostra
          // "-/-" na nota, igual a uma temporada "unwatched", mas SEM
          // riscar o nome/episódios da temporada, já que ela está sendo
          // assistida normalmente, só não tem nota ainda.
          const isNoRating = !!entry.noRating;
          const noteText = hasNote
            ? `${escapeHtml(String(entry.note))}<span class="rank-mal-note-max">/10</span>`
            : ((isUnwatched || isNoRating) ? '-/-' : '—');
          const noteValue = hasNote ? parseFloat(entry.note) : NaN;
          const tierClass = (() => {
            if (!hasNote || isNaN(noteValue)) return '';
            const bucket = Math.floor(noteValue);
            if (bucket >= 10) return ' tier-10';
            if (bucket <= 5) return ' tier-05';
            return ' tier-' + bucket; // tier-6, tier-7, tier-8, tier-9
          })();
          const noteClass = hasNote
            ? tierClass
            : ((isUnwatched || isNoRating) ? ' unwatched' : ' empty');
          return {
            alignable: isAlignable,
            html: `
            <div class="rank-mal-row${isUnwatched ? ' unwatched' : ''}${isAlignable ? '' : ' rank-mal-row-break'}">
              <span class="rank-mal-content"><span class="rank-mal-season">${seasonLabel}</span><span class="rank-mal-eps">${epPart}</span></span>
              <span class="rank-mal-score">
                <span class="rank-mal-dots" aria-hidden="true"></span>
                <span class="rank-mal-note${noteClass}">${noteText}</span>
              </span>
            </div>${realnameRowHtml}`
          };
        });


        // Agrupa as linhas em blocos de alinhamento. Um spacer inicia um
        // bloco novo: ele é um divisor visual e não deve fazer o ":" da
        // temporada anterior acompanhar nomes que vêm depois dele.
        // Linhas não-alinháveis recebem a classe "rank-mal-row-break",
        // ocupando a largura inteira do grid em vez de participar das
        // colunas.
        //
        // O limiar é ">= 1" (não ">= 2"): mesmo com só UMA linha
        // alinhável (ex: One Piece, que só tem "1 temporada" — o resto
        // é filme/especial com ":" no nome, que não conta), o card
        // ainda entra no grupo. Sem isso, o card inteiro cai fora do
        // grid e usa o row-gap de 16px do ".rank-mal-rows" (pensado só
        // pra separar visualmente itens de tipos diferentes) em vez do
        // row-gap de 6px do grid, deixando TODAS as linhas do card
        // (não só a do nome real) visivelmente mais espaçadas que em
        // cards com 2+ temporadas.
        const rowGroups = [[]];
        rowEntries.forEach(row => {
          rowGroups[rowGroups.length - 1].push(row);
          if (row.groupBreak) rowGroups.push([]);
        });
        const rowsHtml = rowGroups
          .filter(group => group.length)
          .map(group => group.some(row => row.alignable)
            ? `<div class="rank-mal-align-group">${group.map(row => row.html).join('')}</div>`
            : group.map(row => row.html).join(''))
          .join('');

        // No Watching Now/Plan to Watch, o logo do MyAnimeList aparece
        // no bloco de temporadas somente quando o anime também possui
        // uma entrada real no My Ranks. Entradas montadas apenas pelo
        // fallback de "seasons" recebem o mesmo fundo, mas sem o logo.
        // Plan to Watch usa o mesmo card de temporadas/episódios, mas
        // propositalmente sem o cabeçalho e sem a logo do MyAnimeList.
        // Os `malName` continuam opcionais e podem ser revelados pelas
        // setas individuais, exatamente como no rawAnimeData.
        if (isPlanToWatch) {
          lightboxMal.innerHTML = `<div class="rank-mal-rows">${rowsHtml}</div>`;
          return;
        }

        if (isWatchingNow) {
          const hasMyRanksEntry = !!(item && Array.isArray(item.mal) && item.mal.length);
          let watchingMyRanksHeaderHtml = '';
          if (hasMyRanksEntry) {
            const watchingMyRanksMalUrl = buildMalProfileSearchUrl(item);
            // A seta é um controle fixo do cabeçalho do MAL: aparece em
            // todos os cards, mesmo quando este anime ainda não possui
            // malName cadastrado em alguma temporada.
            const watchingToggleAllHtml = `<button type="button" class="rank-mal-toggle-all" aria-expanded="false" aria-label="Mostrar todos os nomes das temporadas no MyAnimeList">${MAL_NAME_ARROW_SVG}</button>`;
            watchingMyRanksHeaderHtml = watchingMyRanksMalUrl
              ? `<div class="rank-mal-myranks-header"><a class="rank-mal-label rank-mal-label--mal rank-mal-myranks-logo" href="${watchingMyRanksMalUrl}" target="_blank" rel="noopener" aria-label="Abrir no MyAnimeList"><img class="mal-btn-logo" style="height: 21px; width: auto;" src="assets/logos/myanimelist.webp" alt="MyAnimeList" loading="lazy" decoding="async"></a>${watchingToggleAllHtml}</div>`
              : '';
          }
          lightboxMal.innerHTML = `${watchingMyRanksHeaderHtml}<div class="rank-mal-rows">${rowsHtml}</div>`;
          return;
        }

        // No myranks, o antigo "LINKS ABOUT" some. O logo do
        // MyAnimeList fica diretamente acima das notas por temporada e
        // continua clicável, levando para a lista pessoal filtrada pelo anime.
        const myRanksMalUrl = buildMalProfileSearchUrl(item);
        // Mesmo comportamento no Global Ranking e nas demais listas.
        const toggleAllMalNamesHtml = `<button type="button" class="rank-mal-toggle-all" aria-expanded="false" aria-label="Mostrar todos os nomes das temporadas no MyAnimeList">${MAL_NAME_ARROW_SVG}</button>`;
        const myRanksMalHeaderHtml = myRanksMalUrl
          ? `<div class="rank-mal-myranks-header"><a class="rank-mal-label rank-mal-label--mal rank-mal-myranks-logo" href="${myRanksMalUrl}" target="_blank" rel="noopener" aria-label="Abrir no MyAnimeList"><img class="mal-btn-logo" style="height: 21px; width: auto;" src="assets/logos/myanimelist.webp" alt="MyAnimeList" loading="lazy" decoding="async"></a>${toggleAllMalNamesHtml}</div>`
          : '';
        lightboxMal.innerHTML = `${myRanksMalHeaderHtml}<div class="rank-mal-rows">${rowsHtml}</div>`;
      }

      // Season & Movie Ranks mantém seus próprios IDs/pôsteres, mas o lightbox
      // precisa usar o item original de animeData para exibir Studio, links e
      // notas do MyAnimeList. Este proxy mantém a posição da lista independente
      // e aponta para a linha exata da temporada/filme dentro do bloco MAL.
      const seasonRankLightboxCardCache = new Map();
      function getSeasonRankLightboxCard(seasonCard) {
        if (!seasonCard || currentCategory !== 'seasonRanks') return seasonCard;
        const seasonEntry = (typeof seasonRanksData !== 'undefined' && Array.isArray(seasonRanksData))
          ? seasonRanksData.find(entry => entry && entry.id === seasonCard.id)
          : null;
        if (!seasonEntry || !seasonEntry.sourceAnime) return null;

        const cached = seasonRankLightboxCardCache.get(seasonEntry.id);
        if (cached) return cached;

        const sourceAnime = animeData.find(anime => anime.id === seasonEntry.sourceAnime);
        if (!sourceAnime) return null;

        const seasonIndex = seasonRanksData.findIndex(entry => entry && entry.id === seasonEntry.id);
        const sourceRankIndex = Math.max(0, (globalRankMap[sourceAnime.id] || 1) - 1);
        const holder = document.createElement('ol');
        holder.className = 'ranking mode-true-characters category-all';
        holder.innerHTML = createAnimeCard(sourceAnime, 'all', null, sourceRankIndex);
        const proxy = holder.querySelector('li.anime-item');
        if (!proxy) return null;

        // O número grande no lightbox representa a posição em Seasons & Movies,
        // não a posição global do anime de origem.
        proxy.dataset.lightboxRank = String(seasonIndex + 1);
        proxy.dataset.seasonRankMalLabel = String(seasonEntry.sourceEntry || '');
        proxy.dataset.lightboxCategory = 'seasonRanks';
        seasonRankLightboxCardCache.set(seasonEntry.id, proxy);
        return proxy;
      }

      function getVisibleItems() {
        const visible = Array.from(document.querySelectorAll('.anime-item')).filter(
          // O card "No Anime" (placeholder do Coming Soon) não abre
          // lightbox, então também não entra na navegação por setas/swipe.
          it => !it.classList.contains('hidden-item')
            && !it.classList.contains('anime-item--placeholder')
            && it.offsetParent !== null
        );
        // Também faz as setas/swipes do poster-lightbox percorrerem os itens
        // de origem, mantendo a rolagem na linha MAL correspondente.
        return currentCategory === 'seasonRanks'
          ? visible.map(item => getSeasonRankLightboxCard(item)).filter(Boolean)
          : visible;
      }

      function getAllPlanLightboxItems() {
        if (typeof planToWatchData === 'undefined' || !Array.isArray(planToWatchData)) return [];
        // Com ano e/ou estúdio selecionados nas barras de filtro, o randomizer só
        // sorteia entre os animes que passam nesses filtros. Sem filtro, vale pra todos.
        const filtered = (typeof isListFilterActive === 'function') && isListFilterActive();
        return planToWatchData.map((anime, index) => {
          if (filtered && !matchesActiveListFilters(anime)) return null;
          const cacheKey = String(anime.id || index);
          if (randomPlanCardCache.has(cacheKey)) return randomPlanCardCache.get(cacheKey);
          const template = document.createElement('template');
          template.innerHTML = createAnimeCard(anime, 'plan', null, index).trim();
          const card = template.content.firstElementChild;
          if (card) {
            card.dataset.lightboxRank = String(index + 1);
            randomPlanCardCache.set(cacheKey, card);
          }
          return card;
        }).filter(Boolean);
      }

      // Só faz sentido oferecer "other random anime" se existir mais de um
      // anime no pool atual (ano selecionado ou geral).
      function hasMultipleRandomPlanItems() {
        return getAllPlanLightboxItems().length > 1;
      }

      function pickRandomPlanItem(excludeItem) {
        const candidates = getAllPlanLightboxItems().filter(item => item !== excludeItem);
        if (!candidates.length) return excludeItem || null;
        return candidates[Math.floor(Math.random() * candidates.length)];
      }

      function escapeHtml(str) {
        return String(str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function getRankPosition(item) {
        const storedRank = Number(item && item.dataset && item.dataset.lightboxRank);
        if (Number.isFinite(storedRank) && storedRank > 0) return storedRank;
        // Filtro de ano: a posição mostrada continua sendo a do ranking geral.
        if (isListFilterActive() && YEAR_RANK_KEEP_MODES.has(currentCategory)
            && item.closest && item.closest('#animeRankingList')) {
          const yearRank = getYearRank(currentCategory, item.id);
          if (yearRank) return yearRank;
        }
        const items = getVisibleItems();
        if (items.indexOf(item) === -1) return null;

        // Percorre os irmãos do DOM a partir do item, para trás, contando
        // quantos .anime-item visíveis existem até encontrar o .season-header
        // da divisão atual (ex: "Summer Season 2026"). Isso faz a posição
        // ser relativa à divisão, e não à lista inteira da página.
        // Exceção: no Watching Now a contagem é contínua (não reinicia a
        // cada divisão de temporada), então não para no .season-header.
        const continuousCount = !!(item.closest && item.closest('ol.ranking.category-watching, ol.ranking.category-announced'));
        let pos = 1;
        let sibling = item.previousElementSibling;
        while (sibling) {
          if (!continuousCount && sibling.classList && sibling.classList.contains('season-header')) break;
          if (sibling.classList && sibling.classList.contains('anime-item') &&
              !sibling.classList.contains('anime-item--placeholder') &&
              !sibling.classList.contains('hidden-item') && sibling.offsetParent !== null) {
            pos++;
          }
          sibling = sibling.previousElementSibling;
        }
        return pos;
      }

      // Acha o cabeçalho de divisão (.season-header) mais próximo que
      // precede o card na lista (ex: "Summer Season 2026", "Watched Animes").
      // Retorna TODAS as divisões/categorias às quais o anime pertence
      // (ex: "All Animes" + "Mecha/Cyberpunk"), não só a aba que está aberta.
      function getMembershipTags(animeId) {
        const tags = [];
        const allList = (typeof getFilteredData === 'function') ? getFilteredData('all') : [];
        if (allList.some(a => a.id === animeId)) {
          tags.push({ key: 'all', label: CATEGORY_LABEL.all, color: CATEGORY_HOVER_COLOR.all });
        }
        ['romance', 'isekai', 'sports', 'mecha'].forEach(key => {
          if (SUB_CATEGORY_SETS[key] && SUB_CATEGORY_SETS[key].has(animeId)) {
            tags.push({ key, label: CATEGORY_LABEL[key], color: CATEGORY_HOVER_COLOR[key] });
          }
        });
        // Posição do anime dentro de cada uma dessas listas (ex: #5 em Mecha/Cyberpunk).
        // "Incomplete" e "Announced Sequels" não são listas de ranking
        // (o "MyRanks"), então não fazem sentido com número de posição —
        // aparecem só com o nome, sem "#".
        const RANK_POSITION_KEYS = new Set(['all', 'romance', 'isekai', 'sports', 'mecha']);
        tags.forEach(t => {
          if (!RANK_POSITION_KEYS.has(t.key)) {
            t.position = null;
            return;
          }
          const list = (typeof getFilteredData === 'function') ? getFilteredData(t.key) : [];
          const idx = list.findIndex(a => a.id === animeId);
          t.position = idx === -1 ? null : idx + 1;
        });
        // Se o anime tiver um ou mais episódios na lista "Peak Episodes"
        // (favoriteEpisodesData), adiciona uma tag pra CADA um deles, com
        // a posição de cada um dentro dessa lista (ex: "#1 Peak Episodes"
        // e "#4 Peak Episodes", caso o anime tenha dois entries — usa
        // "animeId" pra ligar o episódio ao anime quando esse campo existe;
        // entries antigos sem "animeId" continuam comparando pelo próprio
        // "id", já que nesses casos id do episódio === id do anime).
        if (typeof favoriteEpisodesData !== 'undefined') {
          const favRanks = (typeof computeFavEpisodeRanks === 'function')
            ? computeFavEpisodeRanks(favoriteEpisodesData)
            : [];
          favoriteEpisodesData.forEach((entry, favIdx) => {
            const entryAnimeId = entry.animeId || entry.id;
            // Episódios com ID próprio (ex: "re-zero-2") precisam de
            // animeId para continuar vinculados ao anime no posterlightbox.
            // O fallback pelo id preserva o comportamento dos entries antigos.
            if (entryAnimeId !== animeId) return;
            const favRank = favRanks[favIdx] != null ? favRanks[favIdx] : favIdx + 1;
            tags.push({
              key: 'favEpisodes',
              label: CATEGORY_LABEL.favEpisodes,
              color: CATEGORY_HOVER_COLOR.favEpisodes,
              position: favRank,
              targetId: entry.id
            });
          });
        }
        // Além das categorias de gênero e do "Peak Episodes" (acima),
        // também confere se o anime pertence às listas "Incomplete" e
        // "Announced Sequels" — usa o próprio getFilteredData pra achar
        // a posição, então basta ver se o id aparece na lista de cada
        // uma. Fica depois do "Peak Episodes" de propósito, pra essa
        // tag aparecer antes do "Incomplete" (ex: "#10 Peak Episodes"
        // antes de "Incomplete").
        ['incomplete', 'plan', 'announced', 'upcoming', 'watching'].forEach(key => {
          const list = (typeof getFilteredData === 'function') ? getFilteredData(key) : [];
          if (list.some(a => a.id === animeId)) {
            const label = String(CATEGORY_LABEL[key] || '').replace(/:\s*$/, '');
            tags.push({ key, label, color: CATEGORY_HOVER_COLOR[key] });
          }
        });
        // Ordem fixa das tags no poster lightbox:
        // All Animes -> rankings secundários -> Peak Episodes ->
        // Watching Now -> Plan to Watch -> Announced Sequels -> Incomplete.
        const LIGHTBOX_TAG_ORDER = {
          all: 0,
          romance: 10,
          isekai: 10,
          sports: 10,
          mecha: 10,
          favEpisodes: 20,
          watching: 30,
          plan: 40,
          announced: 50,
          upcoming: 55,
          incomplete: 60
        };
        tags.sort((a, b) =>
          (LIGHTBOX_TAG_ORDER[a.key] ?? 999) - (LIGHTBOX_TAG_ORDER[b.key] ?? 999)
        );
        return tags;
      }

      function getDivisionInfo(item) {
        let el = item.previousElementSibling;
        while (el) {
          if (el.classList && el.classList.contains('season-header')) {
            const textEl = el.querySelector('.season-text');
            const text = el.getAttribute('data-short-label') || (textEl ? textEl.textContent.trim() : '');
            const color = el.style.getPropertyValue('--season-color') || null;
            return text ? { text, color } : null;
          }
          el = el.previousElementSibling;
        }
        return null;
      }

      // ── Ambient: o próprio poster (borrado via CSS) vira o wallpaper do fundo ──
      const lightboxAmbientImg = document.getElementById('posterLightboxAmbientImg');

      function updateAmbientFromPoster(src) {
        if (!lightboxAmbient || !lightboxAmbientImg) return;
        if (lightboxAmbientImg.src !== src) {
          lightboxAmbient.classList.remove('ready');
          lightboxAmbientImg.src = src;
        }
        // Só revela o wallpaper quando a imagem já carregou, evitando
        // mostrar o quadro em branco/anterior por um instante.
        if (lightboxAmbientImg.complete && lightboxAmbientImg.naturalWidth > 0) {
          lightboxAmbient.classList.add('ready');
        } else {
          lightboxAmbientImg.onload = () => lightboxAmbient.classList.add('ready');
        }
      }

      function primeLightboxVisual(item, forcedPosterSrc, forcedTitle) {
        if (!item) return null;
        const cardImg = item.querySelector('.poster-wrap img.thumb');
        if (!cardImg) return null;

        const posterSrc = forcedPosterSrc
          || cardImg.getAttribute('data-poster-src')
          || cardImg.currentSrc
          || cardImg.src
          || cardImg.getAttribute('data-src');
        const previewSrc = cardImg.currentSrc || cardImg.src || cardImg.getAttribute('data-src');
        const titleEl = item.querySelector('.title-anime');
        const title = forcedTitle != null
          ? forcedTitle
          : (titleEl ? titleEl.textContent : (cardImg.alt || ''));
        const cached = __lightboxPosterCache.get(posterSrc);
        // No mobile o card mostra a thumb horizontal "-search", diferente do
        // pôster vertical do lightbox. Usar essa thumb como prévia instantânea
        // fazia o pôster errado aparecer por um instante antes de trocar pro
        // certo. Só usa a thumb como prévia quando ela É o mesmo arquivo do
        // pôster; caso contrário espera o pôster (que já começou a baixar
        // via preload) em vez de mostrar a imagem errada.
        const previewMatchesPoster = previewSrc === posterSrc;
        const instantSrc = (cached && cached.loaded)
          ? posterSrc
          : (previewMatchesPoster ? previewSrc : '');

        if (instantSrc) lightboxImg.src = instantSrc;
        lightboxImg.alt = title;
        if (lightboxTitle) lightboxTitle.textContent = title;
        return { posterSrc, instantSrc, title, cardImg };
      }

      function setLightboxPosterInstantly(item, posterSrc, title, preserveCategoryPreview = false) {
        // Ao navegar com o cursor ainda sobre uma tag de categoria, não mostre
        // nem por um frame o pôster padrão do anime novo. A prévia correspondente
        // será aplicada assim que as tags do novo item forem renderizadas.
        let primed = null;
        if (preserveCategoryPreview) {
          lightboxImg.alt = title || '';
          if (lightboxTitle) lightboxTitle.textContent = title || '';
        } else {
          // Se o original já estiver pronto, usa-o direto. Caso contrário,
          // só usa a thumb do card como prévia quando ela bate com o pôster
          // (ver primeLightboxVisual); senão espera o pôster real terminar
          // de baixar, em vez de mostrar uma imagem errada no meio do caminho.
          primed = primeLightboxVisual(item, posterSrc, title);
          if (!primed) return;
          updateAmbientFromPoster(primed.instantSrc || posterSrc);
        }

        preloadLightboxPoster(posterSrc, 'high').then(loaded => {
          if (!loaded || currentItem !== item || !lightbox.classList.contains('open')) return;
          // Não deixe o carregamento atrasado do pôster original sobrescrever
          // a prévia que o mouse está mostrando em uma tag de categoria.
          if (categoryTagPreviewActive || (sequelPosterActive && currentItem === item)) return;
          lightboxImg.src = posterSrc;
          updateAmbientFromPoster(posterSrc);
        });

        // Aquece também os vizinhos imediatos do carrossel. Assim as setas
        // e o swipe trocam de pôster sem aguardar rede/decodificação.
        const visibleItems = getVisibleItems();
        const index = visibleItems.indexOf(item);
        const mobileCarousel = window.matchMedia('(max-width: 760px)').matches;
        const neighborOffsets = mobileCarousel
          ? (navigator.connection?.saveData ? [] : [-1, 1])
          : [-2, -1, 1, 2];
        neighborOffsets.forEach(offset => {
          if (index < 0 || !visibleItems.length) return;
          const neighbor = visibleItems[(index + offset + visibleItems.length) % visibleItems.length];
          const neighborImg = neighbor && neighbor.querySelector('.poster-wrap img.thumb');
          const neighborSrc = neighborImg && neighborImg.getAttribute('data-poster-src');
          if (neighborSrc) preloadLightboxPoster(neighborSrc, mobileCarousel ? 'low' : (offset === -1 || offset === 1 ? 'high' : 'auto'));
          preloadBannerFor(bannerSourceForItem(neighbor), 'high');
        });
      }

      // Mesma lógica de ouro/prata/bronze usada na busca (ver
      // searchRankBadgeClass no drawer de busca) — duplicada aqui pois
      // aquela função vive numa IIFE separada e não é visível neste
      // escopo.
      function searchRankBadgeClass(rank) {
        const n = Number(rank);
        return n === 1 ? ' rank-gold' : n === 2 ? ' rank-silver' : n === 3 ? ' rank-bronze' : '';
      }

      // O banner é pedido sempre "fresco": um parâmetro único por carregamento
      // da página faz o service worker/cache do navegador tratarem a URL como
      // nova, então trocar a imagem do banner só exige um F5 (sem limpar
      // cookies/cache do site). O valor fica fixo durante a sessão da página,
      // então abrir/fechar o lightbox não rebaixa a imagem de novo.
      const BANNER_CACHE_BUST = String(Date.now());
      function bannerFreshUrl(src) {
        const url = String(src || '').trim();
        if (!url || /^(data|blob):/i.test(url)) return url;
        const hashIdx = url.indexOf('#');
        const base = hashIdx === -1 ? url : url.slice(0, hashIdx);
        const hash = hashIdx === -1 ? '' : url.slice(hashIdx);
        return base + (base.includes('?') ? '&' : '?') + 'banner-v=' + BANNER_CACHE_BUST + hash;
      }

      // ── Banner automático ──
      // Basta colocar a imagem na pasta de banners, com o MESMO nome do pôster:
      //   assets/images/myranks-images/myranks-banner/<nome>.(jpg|png|webp...)
      //   assets/images/watchingnow-images/watchingnow-banner/<nome>.*
      //   assets/images/plantowatch-images/plantowatch-banner/<nome>.*
      // Se o item tiver "banner" no info.js, esse caminho tem prioridade.
      const BANNER_EXTENSIONS = ['webp'];
      const bannerResolvedCache = new Map(); // chave -> url que carregou ('' = não existe)
      let bannerRenderToken = 0;
      // Mantém o estado enquanto o banner da obra atual ainda está sendo
      // procurado. Isso impede que o poster-hidden saia e volte de repente
      // quando a resolução do banner demora mais que o primeiro intervalo.
      let bannerPending = false;

      function bannerAutoCandidates(source) {
        if (!source || !source.img) return [];
        const path = String(source.img);
        const filename = path.split('/').pop().replace(/\.[^.]+$/, '');
        if (!filename) return [];
        let folder = 'assets/images/myranks-images/myranks-banner';
        if (path.startsWith('assets/images/watchingnow-images/')) folder = 'assets/images/watchingnow-images/watchingnow-banner';
        else if (path.startsWith('assets/images/plantowatch-images/')) folder = 'assets/images/plantowatch-images/plantowatch-banner';
        return BANNER_EXTENSIONS.map(ext => `${folder}/${filename}.${ext}`);
      }

      function bannerCustomPath(source) {
        return source && source.banner ? String(source.banner) : '';
      }

      // ── Pré-carregamento dos banners ──
      // Problemas corrigidos aqui:
      //  1) As extensões eram testadas UMA POR VEZ (jpg → jpeg → png → webp…),
      //     cada tentativa errada custando uma ida e volta de rede (404). Agora
      //     todas são testadas em paralelo e a extensão que funcionou fica salva
      //     (localStorage), então nas próximas visitas não há mais tentativa.
      //  2) Os objetos Image do pré-carregamento eram descartados e o navegador
      //     mobile liberava a imagem decodificada da memória. Agora ficam
      //     retidos em "bannerImageStore" (limitado), já decodificados.
      //  3) O pré-carregamento só começava no toque. Agora roda em segundo
      //     plano (fila leve) para todos os itens e, ao abrir um pôster, os
      //     vizinhos (anterior/próximo) ganham prioridade.
      const BANNER_EXT_STORE_KEY = 'bannerResolvedExt:v1';
      let bannerExtStore = {};
      try { bannerExtStore = JSON.parse(localStorage.getItem(BANNER_EXT_STORE_KEY) || '{}') || {}; } catch (e) {}
      function persistBannerExt(key, url) {
        try {
          if (bannerExtStore[key] === url) return;
          bannerExtStore[key] = url;
          localStorage.setItem(BANNER_EXT_STORE_KEY, JSON.stringify(bannerExtStore));
        } catch (e) {}
      }

      // ── Itens SEM banner (cache negativo persistente) ──
      // Quem não tem banner dava 404 em todas as extensões a cada carregamento
      // da página (o aquecimento em segundo plano testa todos os itens), enchendo
      // o console. Agora o "não existe" fica salvo; os preloads automáticos
      // (segundo plano, hover/toque, vizinhos) pulam esses itens. Só ao ABRIR o
      // pôster do item o banner é conferido de novo, então um banner novo
      // aparece com um F5. Para refazer a checagem de todos: clearBannerMissCache().
      const BANNER_MISS_KEY = 'bannerMissing:v1';
      const BANNER_MISS_TTL = 7 * 24 * 60 * 60 * 1000; // 7 dias
      let bannerMissStore = {};
      try { bannerMissStore = JSON.parse(localStorage.getItem(BANNER_MISS_KEY) || '{}') || {}; } catch (e) {}
      function persistBannerMisses() {
        try { localStorage.setItem(BANNER_MISS_KEY, JSON.stringify(bannerMissStore)); } catch (e) {}
      }
      function bannerMissId(cands) { return cands && cands.length ? cands[0] : ''; }
      function isBannerMissRecent(cands) {
        const t = bannerMissStore[bannerMissId(cands)];
        return !!t && (Date.now() - t) < BANNER_MISS_TTL;
      }
      function markBannerMiss(cands) {
        const id = bannerMissId(cands);
        if (!id) return;
        bannerMissStore[id] = Date.now();
        persistBannerMisses();
      }
      function clearBannerMiss(cands) {
        const id = bannerMissId(cands);
        if (id && bannerMissStore[id]) { delete bannerMissStore[id]; persistBannerMisses(); }
      }
      window.clearBannerMissCache = function() {
        bannerMissStore = {};
        try { localStorage.removeItem(BANNER_MISS_KEY); } catch (e) {}
      };

      const bannerImageStore = new Map(); // url -> { image, loaded, promise }
      const BANNER_STORE_LIMIT = 24;
      function loadBannerImage(url, priority = 'auto') {
        let entry = bannerImageStore.get(url);
        if (entry) {
          if (priority === 'high' && entry.image && 'fetchPriority' in entry.image) entry.image.fetchPriority = 'high';
          // reinsere para manter a ordem de uso recente (LRU)
          bannerImageStore.delete(url);
          bannerImageStore.set(url, entry);
          return entry.promise;
        }
        const image = new Image();
        image.decoding = 'async';
        if ('fetchPriority' in image) image.fetchPriority = priority;
        entry = { image, loaded: false, promise: null };
        entry.promise = new Promise(resolve => {
          image.onload = () => {
            entry.loaded = true;
            const done = () => resolve(true);
            if (image.decode) image.decode().then(done, done); else done();
          };
          image.onerror = () => { bannerImageStore.delete(url); resolve(false); };
        });
        bannerImageStore.set(url, entry);
        image.src = url;
        if (bannerImageStore.size > BANNER_STORE_LIMIT) {
          for (const [k, v] of bannerImageStore) {
            if (k !== url && v.loaded) bannerImageStore.delete(k);
            if (bannerImageStore.size <= BANNER_STORE_LIMIT) break;
          }
        }
        return entry.promise;
      }

      // Resolve qual candidato existe (todos em paralelo; vence a ordem de prioridade).
      const bannerResolving = new Map(); // key -> Promise<string>
      function resolveBannerUrl(cands, priority = 'auto') {
        const key = cands.join('|');
        const known = bannerResolvedCache.get(key);
        if (known !== undefined) return Promise.resolve(known);
        if (bannerResolving.has(key)) return bannerResolving.get(key);

        const saved = bannerExtStore[key];
        const p = (async () => {
          // 1) extensão já conhecida de visitas anteriores: tenta só ela
          if (saved && cands.includes(saved)) {
            const ok = await loadBannerImage(bannerFreshUrl(saved), priority);
            if (ok) { bannerResolvedCache.set(key, saved); return saved; }
          }
          // 2) descoberta em paralelo
          const results = await Promise.all(cands.map(c => loadBannerImage(bannerFreshUrl(c), priority)));
          const idx = results.findIndex(Boolean);
          if (idx === -1) { bannerResolvedCache.set(key, ''); markBannerMiss(cands); return ''; }
          const winner = cands[idx];
          bannerResolvedCache.set(key, winner);
          persistBannerExt(key, winner);
          clearBannerMiss(cands);
          // libera da memória as variantes que não existiam (já falharam e foram removidas)
          return winner;
        })().finally(() => bannerResolving.delete(key));
        bannerResolving.set(key, p);
        return p;
      }

      const bannerPreloaded = new Set();
      function preloadBannerFor(source, priority = 'auto') {
        try {
          const cands = bannerCustomPath(source) ? [bannerCustomPath(source)] : bannerAutoCandidates(source);
          if (!cands.length) return;
          const key = cands.join('|');
          if (bannerResolvedCache.get(key) === '') return;
          if (isBannerMissRecent(cands)) return; // já se sabe que não tem banner
          if (bannerPreloaded.has(key) && priority !== 'high') return;
          bannerPreloaded.add(key);
          resolveBannerUrl(cands, priority);
        } catch (e) {}
      }

      // Fila em segundo plano: aquece os banners de todos os itens aos poucos,
      // sem competir com a abertura do pôster (1 por vez, em tempo ocioso).
      function warmAllBanners() {
        try {
          if (navigator.connection && navigator.connection.saveData) return;
          const all = [].concat(animeData, watchingData, planToWatchData);
          const queue = all.filter(Boolean);
          const idle = window.requestIdleCallback
            ? (fn) => window.requestIdleCallback(fn, { timeout: 2500 })
            : (fn) => setTimeout(fn, 400);
          const pump = () => {
            // Dá prioridade à rede para o que o usuário está vendo: pausa
            // enquanto a aba está oculta ou uma nota do MAL está sendo buscada.
            if (document.hidden || jikanForegroundPending > 0) { setTimeout(pump, 1500); return; }
            const batch = queue.splice(0, 1);
            if (!batch.length) return;
            const jobs = batch.map(src => {
              const cands = bannerCustomPath(src) ? [bannerCustomPath(src)] : bannerAutoCandidates(src);
              if (!cands.length) return Promise.resolve();
              const key = cands.join('|');
              if (bannerResolvedCache.get(key) !== undefined || bannerPreloaded.has(key)) return Promise.resolve();
              if (isBannerMissRecent(cands)) return Promise.resolve(); // sem banner: não pede de novo
              bannerPreloaded.add(key);
              return resolveBannerUrl(cands, 'low');
            });
            Promise.all(jobs).then(() => idle(pump), () => idle(pump));
          };
          idle(pump);
        } catch (e) {}
      }
      if (document.readyState === 'complete') setTimeout(warmAllBanners, 1200);
      else window.addEventListener('load', () => setTimeout(warmAllBanners, 1200), { once: true });

      function bannerSourceForItem(li) {
        if (!li || !li.id) return null;
        return animeData.find(a => a.id === li.id)
          || watchingData.find(a => a.id === li.id)
          || planToWatchData.find(a => a.id === li.id)
          || null;
      }

      ['pointerover', 'touchstart'].forEach(evt => {
        document.addEventListener(evt, (e) => {
          const li = e.target && e.target.closest ? e.target.closest('li.anime-item') : null;
          const src = bannerSourceForItem(li);
          if (src) preloadBannerFor(src, 'high');
        }, { passive: true });
      });

      // ── Botão "nome em japonês" (あ) ──
      // Fica ao lado dos botões de busca/som/fechar. Ao clicar, troca o
      // título do anime pelo PRIMEIRO "malName" cadastrado (nome romanizado
      // do MyAnimeList, ex: "Code Geass: Hangyaku no Lelouch"); clicar de
      // novo volta ao título normal. Vale para todos os tipos de pôster
      // (inclusive o modo simples). Se não há malName, ou ele é igual ao
      // título, o botão nem aparece. Usa só o 1º malName (ignora separadores).
      const jpNameBtn = document.createElement('button');
      jpNameBtn.type = 'button';
      jpNameBtn.className = 'poster-lightbox-jpname';
      jpNameBtn.setAttribute('aria-pressed', 'false');
      jpNameBtn.setAttribute('aria-hidden', 'true');
      jpNameBtn.tabIndex = -1;
      (searchBtn && searchBtn.parentNode ? searchBtn.parentNode : lightbox)
        .insertBefore(jpNameBtn, searchBtn || null);

      let jpState = { id: '', title: '', jpName: '', active: false };
      // Animes que o usuário deixou em japonês (um por um, pelo id). Fica
      // só em memória: sobrevive a fechar/abrir o lightbox e a trocar de
      // anime, mas é zerado ao fechar ou recarregar o site. Ligar em um
      // anime NÃO afeta os outros.
      const jpActiveIds = new Set();

      function normalizeJpCompare(str) {
        return String(str || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/\s+/g, ' ')
          .trim();
      }

      function firstJpNameOf(source) {
        if (!source || !Array.isArray(source.mal)) return '';
        for (const m of source.mal) {
          if (!m || isMalDividerEntry(m)) continue;
          if (typeof m.malName === 'string' && m.malName.trim()) return m.malName.trim();
        }
        return '';
      }

      // Nome do MyAnimeList de um objeto de anime: o 1º "malName" da lista
      // "mal" ou, se não houver, um campo "malName" direto no objeto (dá pra
      // cadastrar assim em qualquer lista que não tenha o array "mal").
      function jpNameOfSource(source) {
        if (!source) return '';
        const fromMal = firstJpNameOf(source);
        if (fromMal) return fromMal;
        return (typeof source.malName === 'string' && source.malName.trim()) ? source.malName.trim() : '';
      }

      // Procura o nome em TODAS as listas, na ordem de preferência. Começa
      // pelas mesmas fontes usadas no bloco de temporadas (renderMalScores)
      // e depois tenta o mesmo id nas demais listas — assim Watching Now,
      // Plan to Watch, Announced Sequels etc. também acham o nome quando o
      // mesmo anime tem malName em outra lista.
      function jpNameFor(item) {
        if (!item || !item.id) return '';
        const id = item.id;
        const isPlan = item.hasAttribute('data-plan-to-watch');
        const isWatching = item.hasAttribute('data-watching-now');
        const titleForId = (typeof ANIME_TITLE_BY_ID !== 'undefined') ? ANIME_TITLE_BY_ID[id] : undefined;
        const inList = (list, pred) => (typeof list !== 'undefined' && Array.isArray(list)) ? list.find(pred) : null;
        const byId = a => a && a.id === id;
        const candidates = [
          isPlan ? inList(typeof planToWatchData !== 'undefined' ? planToWatchData : undefined, byId) : null,
          inList(typeof animeData !== 'undefined' ? animeData : undefined,
            a => a.id === id || (isWatching && !isPlan && titleForId && a.title === titleForId)),
          isWatching ? inList(typeof watchingData !== 'undefined' ? watchingData : undefined, byId) : null,
          inList(typeof animeData !== 'undefined' ? animeData : undefined, byId),
          inList(typeof watchingData !== 'undefined' ? watchingData : undefined, byId),
          inList(typeof planToWatchData !== 'undefined' ? planToWatchData : undefined, byId),
          inList(typeof trueCharactersData !== 'undefined' ? trueCharactersData : undefined, byId)
        ];
        for (const source of candidates) {
          const name = jpNameOfSource(source);
          if (name) return name;
        }
        return '';
      }

      // Encosta os botões de nome japonês e esconder pôster à esquerda
      // dos controles que realmente ficam na barra superior.
      // O mini player de som é flutuante e não participa desse cálculo.
      function positionJpNameBtn() {
        // Durante o gesto de puxar para fechar (mobile), o posterlightbox tem
        // transform (translate + scale). Os botões "position: fixed" dentro dele
        // passam a ter o posterlightbox como referência e já acompanham o
        // movimento sozinhos. Se recalcularmos agora, o getBoundingClientRect
        // devolve valores JÁ transformados e o transform seria aplicado duas
        // vezes (botão 文A/EN deslocado). Então não mexe até o gesto terminar.
        if (lightbox.classList.contains('mobile-pull-dragging') ||
            lightbox.classList.contains('mobile-pull-rebounding') ||
            lightbox.classList.contains('mobile-pull-closing')) return;
        const jpVisible = jpNameBtn.classList.contains('visible') && !newPosterStyleActive;
        const newStyleVisible = newPosterStyleBtn.classList.contains('visible');
        // Botão de esconder/mostrar pôster: no desktop ele entra neste mesmo
        // grupo (à esquerda do あ, ou do botão mais à esquerda se o あ não
        // aparecer). No mobile ele continua no canto superior esquerdo (CSS).
        const hideBtn = lightbox.querySelector('.poster-lightbox-hide-poster');
        const isDesktopTop = window.matchMedia('(min-width: 761px)').matches;
        if (hideBtn && !isDesktopTop) {
          ['top', 'right', 'width', 'height'].forEach(p => hideBtn.style.removeProperty(p));
        }
        const hideShown = !!hideBtn && isDesktopTop && getComputedStyle(hideBtn).display !== 'none';
        if (!jpVisible && !newStyleVisible && !hideShown) return;
        const toggled = [randomizerLightboxBtn, calendarBtn];
        let left = Infinity;
        let ref = null;
        [searchBtn, randomizerLightboxBtn, calendarBtn, closeBtn].forEach(b => {
          if (!b) return;
          if (toggled.includes(b) && !b.classList.contains('visible')) return;
          const cs = getComputedStyle(b);
          if (cs.display === 'none' || cs.visibility === 'hidden') return;
          const r = b.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return;
          if (r.left < left) { left = r.left; ref = r; }
        });
        if (!ref) return;
        const vw = document.documentElement.clientWidth;
        // Espaço entre os botões = o mesmo que já existe entre busca e X. Assim o あ
        // e o de esconder pôster ficam exatamente na grade dos demais (antes eram
        // 2px mais colados, e tudo "andava" ao alternar entre あ e o botão de som).
        let gap = 8;
        if (searchBtn && closeBtn) {
          const sr = searchBtn.getBoundingClientRect();
          const cr = closeBtn.getBoundingClientRect();
          const g = Math.round(cr.left - sr.right);
          if (sr.width > 0 && cr.width > 0 && g >= 0 && g <= 24) gap = g;
        }
        let leftEdge = left;
        // O layout alternativo fica imediatamente à esquerda dos controles;
        // o botão de idioma (JP/EN) fica à esquerda dele.
        if (newStyleVisible) {
          newPosterStyleBtn.style.width = ref.width + 'px';
          newPosterStyleBtn.style.height = ref.height + 'px';
          newPosterStyleBtn.style.top = ref.top + 'px';
          newPosterStyleBtn.style.right = Math.round(vw - leftEdge + gap) + 'px';
          leftEdge -= ref.width + gap;
        }
        if (jpVisible) {
          jpNameBtn.style.width = ref.width + 'px';
          jpNameBtn.style.height = ref.height + 'px';
          jpNameBtn.style.top = ref.top + 'px';
          jpNameBtn.style.right = Math.round(vw - leftEdge + gap) + 'px';
          leftEdge -= ref.width + gap;
        }
        if (hideShown) {
          hideBtn.style.width = ref.width + 'px';
          hideBtn.style.height = ref.height + 'px';
          hideBtn.style.top = ref.top + 'px';
          hideBtn.style.right = Math.round(vw - leftEdge + gap) + 'px';
        }
      }
      function schedulePositionJpNameBtn() {
        requestAnimationFrame(() => {
          positionJpNameBtn();
          requestAnimationFrame(positionJpNameBtn);
        });
        setTimeout(positionJpNameBtn, 220);
      }
      window.addEventListener('resize', () => {
        schedulePositionJpNameBtn();
        if (currentItem && lightbox.classList.contains('open')) {
          updateNewPosterStyleAvailability(currentItem);
        } else if (!window.matchMedia('(min-width: 761px)').matches) {
          newPosterStyleBtn.classList.remove('visible');
          newPosterStyleBtn.setAttribute('aria-hidden', 'true');
          newPosterStyleBtn.tabIndex = -1;
          setNewPosterStyleActive(false, true);
        }
      }, { passive: true });
      if (typeof MutationObserver !== 'undefined') {
        // Reposiciona já no microtask (antes do próximo frame) para os botões
        // não darem um "pulo" quando outro botão do grupo aparece/some.
        const jpObserver = new MutationObserver(() => { positionJpNameBtn(); schedulePositionJpNameBtn(); });
        // O botão de esconder pôster aparece/some junto com o banner (classe has-banner).
        jpObserver.observe(lightbox, { attributes: true, attributeFilter: ['class'] });
        [searchBtn, randomizerLightboxBtn, calendarBtn, newPosterStyleBtn].forEach(b => {
          if (b) jpObserver.observe(b, { attributes: true, attributeFilter: ['class'] });
        });
      }

      // Aparência do botão conforme o modo: no normal mostra o ícone de idiomas (trocar
      // para japonês); com o nome em japonês ativo vira "EN" (trocar para
      // inglês). O tooltip usa o mesmo [data-tooltip] dos outros botões.
      // Ícone "idiomas" (traço, mesmo estilo dos botões de busca/som/fechar).
      const JP_NAME_ICON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>';
      function setJpBtnMode(active) {
        const label = active ? 'Name in English' : 'Name in Japanese';
        jpNameBtn.innerHTML = '<span class="poster-lightbox-jpname-glyph">' + (active ? 'EN' : JP_NAME_ICON_SVG) + '</span>';
        jpNameBtn.dataset.tooltip = label;
        jpNameBtn.setAttribute('aria-label', label);
        jpNameBtn.removeAttribute('title');
        jpNameBtn.classList.toggle('is-active', active);
        jpNameBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
      setJpBtnMode(false);

      function applyJpTitle() {
        if (!lightboxTitle && !lightboxSimpleCaption) return;
        const shownTitle = jpState.active ? jpState.jpName : jpState.title;
        if (lightboxTitle) lightboxTitle.innerHTML = escapeHtml(shownTitle);
        // Modo simples (sem painel completo) mostra o nome na legenda.
        const simpleTitle = lightboxSimpleCaption && lightboxSimpleCaption.querySelector('.poster-lightbox-simple-title');
        if (simpleTitle) simpleTitle.textContent = shownTitle;
        setJpBtnMode(jpState.active);
      }

      function hideJpNameBtn() {
        jpState = { id: '', title: '', jpName: '', active: false };
        jpNameBtn.classList.remove('visible');
        setJpBtnMode(false);
        jpNameBtn.setAttribute('aria-hidden', 'true');
        jpNameBtn.tabIndex = -1;
      }

      // Chamado toda vez que o lightbox mostra um anime (já com o título
      // normal aplicado): volta sempre ao nome original e decide se o
      // botão deve aparecer.
      function updateJpNameButton(item, title) {
        hideJpNameBtn();
        // Episódios favoritos mostram o nome do episódio, não do anime.
        if (typeof currentCategory !== 'undefined' && currentCategory === 'favEpisodes') return;
        const jpName = jpNameFor(item);
        if (!jpName || normalizeJpCompare(jpName) === normalizeJpCompare(title)) return;
        jpState = { id: item.id, title, jpName, active: jpActiveIds.has(item.id) };
        if (jpState.active) applyJpTitle();
        jpNameBtn.classList.add('visible');
        jpNameBtn.setAttribute('aria-hidden', 'false');
        jpNameBtn.tabIndex = 0;
        schedulePositionJpNameBtn();
      }

      jpNameBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!jpState.jpName) return;
        jpState.active = !jpState.active;
        if (jpState.active) jpActiveIds.add(jpState.id); else jpActiveIds.delete(jpState.id);
        applyJpTitle();
      });

      function hideLightboxBanner() {
        bannerPending = false;
        lightbox.classList.remove('has-banner');
        lightboxBanner.classList.remove('ready');
        lightboxBannerImg.onload = null;
        lightboxBannerImg.onerror = null;
        lightboxBannerImg.removeAttribute('src');
        if (lightboxBannerImgBlur) lightboxBannerImgBlur.removeAttribute('src');
      }

      function applyLightboxBanner(source) {
        if (!lightboxBanner || !lightboxBannerImg) return;
        const token = ++bannerRenderToken;
        bannerPending = false;
        const candidates = bannerCustomPath(source)
          ? [bannerCustomPath(source)]
          : bannerAutoCandidates(source);
        const cacheKey = candidates.join('|');
        if (!candidates.length || bannerResolvedCache.get(cacheKey) === '') {
          hideLightboxBanner();
          return;
        }
        bannerPending = true;
        lightboxBannerImg.style.objectPosition = (source && source.bannerPosition) || '';
        lightboxBannerImg.style.transformOrigin = '';
        lightboxBannerImg.style.setProperty('--banner-shift-x', '');
        if (lightboxBannerImgBlur) lightboxBannerImgBlur.style.objectPosition = lightboxBannerImg.style.objectPosition;

        const show = (next) => {
          if (token !== bannerRenderToken) return;
          if (!next) { hideLightboxBanner(); return; }
          const url = bannerFreshUrl(next);
          const reveal = () => {
            if (token !== bannerRenderToken) return;
            bannerPending = false;
            if (lightboxBannerImgBlur && lightboxBannerImgBlur.getAttribute('src') !== url) lightboxBannerImgBlur.src = url;
            lightbox.classList.add('has-banner');
            lightboxBanner.classList.add('ready');
          };
          lightboxBannerImg.onerror = () => {
            if (token !== bannerRenderToken) return;
            bannerPending = false;
            bannerResolvedCache.set(cacheKey, '');
            hideLightboxBanner();
          };
          // Já exibindo essa mesma imagem: só garante a visibilidade.
          if (lightboxBannerImg.getAttribute('src') === url
              && lightboxBannerImg.complete && lightboxBannerImg.naturalWidth > 0) {
            reveal();
            return;
          }
          lightbox.classList.remove('has-banner');
          lightboxBanner.classList.remove('ready');
          lightboxBannerImg.onload = reveal;
          lightboxBannerImg.src = url;
          // Imagem em memória (pré-carregada e decodificada): mostra na hora.
          if (lightboxBannerImg.complete && lightboxBannerImg.naturalWidth > 0) reveal();
        };

        // Caminho rápido: URL já resolvida e imagem já em memória → síncrono.
        const known = bannerResolvedCache.get(cacheKey);
        if (known) { show(known); return; }

        // Caminho lento (primeira vez): resolve todas as extensões em paralelo
        // com prioridade alta, em vez de tentar uma por vez.
        lightbox.classList.remove('has-banner');
        lightboxBanner.classList.remove('ready');
        resolveBannerUrl(candidates, 'high').then(show);
      }

      // ── Aba "FILLER EPISODES" (Plan to Watch) ──
      // Lê o campo opcional "fillers" ({ of, eps: ["33", "64-108", ...] }) da
      // entrada do anime em info.js. O elemento é criado sob demanda logo
      // abaixo do bloco do MyAnimeList e fica vazio (escondido) nos demais.
      let lightboxFillers = document.getElementById('posterLightboxFillers');
      function ensureFillersEl() {
        if (lightboxFillers && lightboxFillers.isConnected) return lightboxFillers;
        if (!lightboxMal || !lightboxMal.parentNode) return null;
        lightboxFillers = document.createElement('div');
        lightboxFillers.id = 'posterLightboxFillers';
        lightboxFillers.className = 'poster-lightbox-fillers';
        lightboxMal.parentNode.insertBefore(lightboxFillers, lightboxMal.nextSibling);
        return lightboxFillers;
      }
      function renderFillers(animeId, enabled) {
        const el = ensureFillersEl();
        if (!el) return;
        const entry = enabled ? planToWatchData.find(a => a.id === animeId) : null;
        const fillers = entry && entry.fillers;
        const list = fillers && Array.isArray(fillers.eps) ? fillers.eps : [];
        if (!list.length) { el.innerHTML = ''; return; }
        let total = 0;
        const chips = list.map(raw => {
          const parts = String(raw).split(/\s*[-–]\s*/).map(n => parseInt(n, 10));
          const from = parts[0];
          const to = parts.length > 1 && Number.isFinite(parts[1]) ? parts[1] : from;
          if (Number.isFinite(from) && Number.isFinite(to)) total += Math.abs(to - from) + 1;
          const text = from === to || !Number.isFinite(to) ? String(from) : `${from}–${to}`;
          return `<span class="poster-lightbox-fillers-chip">${escapeHtml(text)}</span>`;
        }).join('');
        const baseCount = fillers.of ? `${total} / ${fillers.of} EPS` : `${total} EPS`;
        const countText = fillers.note ? `${String(fillers.note).toUpperCase()} · ${baseCount}` : baseCount;
        el.innerHTML = `<div class="poster-lightbox-fillers-head">`
          + `<span class="poster-lightbox-fillers-label">FILLER EPISODES</span>`
          + `<span class="poster-lightbox-fillers-count">${escapeHtml(countText)}</span>`
          + `</div><div class="poster-lightbox-fillers-list">${chips}</div>`;
      }

      // Mantém a posição vertical do layout alternativo ao avançar/voltar
      // entre pôsteres. Quando o usuário já está na região inferior, ancora
      // a próxima obra no fim do conteúdo, mesmo que ela tenha outra altura.
      let pendingNewPosterScrollRestore = null;
      function captureNewPosterStyleScroll() {
        if (!newPosterStyleActive || !newPosterStyleView) return null;
        const maxScroll = Math.max(0, newPosterStyleView.scrollHeight - newPosterStyleView.clientHeight);
        const top = Math.max(0, newPosterStyleView.scrollTop || 0);
        if (maxScroll <= 1 || top <= 1) return { atTop: true, atBottom: false, ratio: 0 };
        const ratio = Math.min(1, top / maxScroll);
        const bottomGap = maxScroll - top;
        return {
          atTop: false,
          atBottom: ratio >= 0.78 || bottomGap <= Math.max(100, newPosterStyleView.clientHeight * 0.14),
          ratio
        };
      }

      function restoreNewPosterStyleScroll() {
        const saved = pendingNewPosterScrollRestore;
        pendingNewPosterScrollRestore = null;
        if (!saved || !newPosterStyleActive || !newPosterStyleView) return;
        // Aguarda o painel do próximo anime terminar de ser reconstruído.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (!newPosterStyleActive || !newPosterStyleView.isConnected) return;
          const view = newPosterStyleView;
          const maxScroll = Math.max(0, view.scrollHeight - view.clientHeight);
          const target = saved.atBottom
            ? maxScroll
            : saved.atTop
              ? 0
              : Math.min(maxScroll, Math.max(0, maxScroll * saved.ratio));
          // O CSS do view usa scroll-behavior:smooth; durante a restauração
          // precisamos aplicar o ponto diretamente, sem animar a rolagem.
          const previousBehavior = view.style.scrollBehavior;
          view.style.scrollBehavior = 'auto';
          view.scrollTop = target;
          requestAnimationFrame(() => { view.style.scrollBehavior = previousBehavior; });
        }));
      }

      function showItem(item) {
        if (!item) return;
        // Invalida testes anteriores. Ao trocar de um layout alternativo para
        // outro, o layout alternativo CONTINUA ativo (só o conteúdo fica
        // escondido sobre o fundo escuro) até as duas artes do próximo anime
        // estarem carregadas — assim o pôster original nunca aparece de relance.
        // Só volta ao original se o próximo anime não tiver os dois arquivos.
        newPosterAssetToken++;
        pendingNewPosterScrollRestore = captureNewPosterStyleScroll();
        newPosterStyleWanted = newPosterStyleActive || newPosterStyleWanted;
        const nextPosterId = item.id ? String(item.id).trim() : '';
        const keepAlternativeLayout = newPosterStyleActive
          && !!nextPosterId
          && window.matchMedia('(min-width: 761px)').matches
          && !newPosterAssetsKnownMissing(nextPosterId);
        if (keepAlternativeLayout) {
          newPosterStyleView.classList.add('is-switching');
        } else {
          pendingNewPosterScrollRestore = null;
          newPosterStyleView.classList.remove('is-switching');
          setNewPosterStyleActive(false, true);
          newPosterStyleBtn.classList.remove('visible');
          newPosterStyleBtn.setAttribute('aria-hidden', 'true');
          newPosterStyleBtn.tabIndex = -1;
        }
        const posterWrap = item.querySelector('.poster-wrap');
        const img = posterWrap ? posterWrap.querySelector('.thumb') : null;
        if (!img) {
          pendingNewPosterScrollRestore = null;
          newPosterStyleView.classList.remove('is-switching');
          setNewPosterStyleActive(false, true);
          return;
        }

        // Se o usuário navega para outro anime mantendo o mouse exatamente
        // sobre a tag Watching Now / Announced Sequels, o DOM antigo ainda
        // identifica essa posição. Preserva a prévia quando o próximo anime
        // também tem uma tag de categoria, para o pôster original não piscar.
        const hoveredCategoryTagBeforeChange = getCategoryTagAtPointer();
        const nextItemHasCategoryPreview = hoveredCategoryTagBeforeChange
          && getMembershipTags(item.id).some(tag => tag.key === 'watching' || tag.key === 'announced');
        const preserveCategoryPreviewForNextItem = Boolean(nextItemHasCategoryPreview);
        categoryTagPreviewActive = preserveCategoryPreviewForNextItem;
        categoryTagPreviewMode = preserveCategoryPreviewForNextItem
          ? hoveredCategoryTagBeforeChange.dataset.mode
          : '';
        // Invalida qualquer carregamento da prévia pertencente à obra anterior.
        categoryTagPreviewToken++;
        // No All Ranks desktop, o card pode estar usando um blob reduzido
        // para ficar tão leve quanto o Plan to Watch. O lightbox sempre
        // abre o data-src original, mantendo resolução e identificação
        // do MyRanks intactas.
        const cardSrc = img.currentSrc || img.src || img.getAttribute('data-src');
        // O card mobile usa a imagem horizontal "-search", mas o
        // posterlightbox precisa continuar usando o pôster original.
        // Separar as duas fontes também preserva a detecção de MyRanks,
        // responsável pelo painel completo (studio/ano/notas).
        const src = img.getAttribute('data-poster-src') || cardSrc;
        if (!src) return;

        sequelPosterToggleToken++;
        sequelPosterActive = false;
        sequelPosterDefaultSrc = src;
        const sequelAnimeSource = animeData.find(a => a.id === item.id)
          || watchingData.find(a => a.id === item.id)
          || planToWatchData.find(a => a.id === item.id)
          || upcomingAnimeData.find(a => a.id === item.id);
        const explicitNextSeasonKey = item.getAttribute('data-ns-key') || '';
        // Usa a mesma entrada que está visível na faixa do card atual.
        // Cards de Announced Sequels preservam sua chave específica.
        const selectedNextSeasonKey = getActiveNextSeasonKey(
          item.id,
          currentCategory,
          explicitNextSeasonKey
        ) || explicitNextSeasonKey || item.id;
        const sequelInfo = nextSeasonMap[selectedNextSeasonKey];
        // Banner: automático pela pasta (ou manual via "banner" no info.js)
        applyLightboxBanner(sequelAnimeSource);
        sequelPosterAltSrc = sequelInfo && sequelAnimeSource && sequelAnimeSource.img
          ? sequelsThumbSrc(sequelAnimeSource.img, selectedNextSeasonKey)
          : '';
        if (lightboxAnnounce) {
          const canToggleSequelPoster = Boolean(sequelInfo && sequelInfo.info && sequelPosterAltSrc);
          lightboxAnnounce.classList.toggle('is-sequel-toggle', canToggleSequelPoster);
          lightboxAnnounce.classList.remove('is-sequel-active');
          if (canToggleSequelPoster) {
            lightboxAnnounce.setAttribute('role', 'button');
            lightboxAnnounce.setAttribute('tabindex', '0');
            lightboxAnnounce.setAttribute('aria-pressed', 'false');
            lightboxAnnounce.setAttribute('aria-label', 'Alternar para a imagem da temporada anunciada');
          } else {
            lightboxAnnounce.removeAttribute('role');
            lightboxAnnounce.removeAttribute('tabindex');
            lightboxAnnounce.removeAttribute('aria-pressed');
            lightboxAnnounce.removeAttribute('aria-label');
          }
        }

        const titleEl = item.querySelector('.title-anime');
        const title = titleEl ? titleEl.textContent : (img.alt || '');
        const rankPos = getRankPosition(item);

        if (title) setPageTitle(`${DEFAULT_PAGE_TITLE} - ${title}`);

        // Modo simples: animes que NÃO usam myranks nem watchingnow/plan-
        // to-watch (ex: announced-unwatched, bestepisodes) mostram só a
        // imagem ampliada, com a categoria acima e a posição/nome abaixo.
        // Watching Now e Plan to Watch usam o painel completo (igual ao
        // myranks), com os botões de Anime-Planet/Crunchyroll/MAL no
        // lugar do bloco de notas do MyAnimeList (ver renderMalScores).
        const isWatchingNow = item.hasAttribute('data-watching-now');
        // Plan to Watch usa o mesmo painel completo do Watching Now (em
        // vez do modo simples, só com a imagem ampliada) — mostra os
        // botões de Anime-Planet/Crunchyroll/MAL e os campos de meta,
        // igual ao Watching Now (ver renderMeta/renderMalScores abaixo).
        const isPlanToWatch = item.hasAttribute('data-plan-to-watch');
        // "Unwatched or in Progress" (dentro de Announced Sequels) também
        // usa o painel completo (Studio/Lançamento + notas do MAL por
        // temporada), em vez do modo simples antigo (só pôster + tag de
        // anúncio) — ver atributo "data-rich-panel" no createAnimeCard.
        const isAnnouncedRichPanel = item.hasAttribute('data-rich-panel');
        // Upcoming Animes: painel completo, mas com campos próprios
        // (Source / MAL Score / Studio / Year) — ver renderUpcomingMeta.
        const isUpcoming = item.hasAttribute('data-upcoming');
        const isRichPanel = isWatchingNow || isPlanToWatch || isAnnouncedRichPanel || isUpcoming;
        // Aceita tanto a pasta original (assets/images/myranks-images/myranks/) quanto
        // a pasta "-sequels" usada pelos cards "watched" de Announced
        // Sequels (ver sequelsThumbSrc), senão esses itens caíam no
        // modo simples por engano (perdendo Studio/Ano/notas do MAL).
        const isMyRanks = /myranks-images\/myranks(?:-sequels)?\//.test(src) && !isRichPanel;
        const animePlanetUrl = item.getAttribute('data-anime-planet-url')
          || item.getAttribute('data-watchnow-anime-planet-url');
        const crunchyrollUrl = item.getAttribute('data-crunchyroll-url');
        const netflixUrl = item.getAttribute('data-netflix-url');
        const watchNowMalUrl = item.getAttribute('data-watchnow-mal-url');
        lightbox.classList.toggle('simple-mode', !(isMyRanks || isRichPanel));
        lightbox.classList.toggle('watching-now-mode', isWatchingNow);
        lightbox.classList.toggle('plan-to-watch-mode', isPlanToWatch);
        lightbox.classList.toggle('upcoming-mode', isUpcoming);
        // O botão Search também fica disponível nos posterlightbox de Upcoming Animes.
        // Limpa qualquer estado de ocultação para manter o botão acessível em todas as listas.
        if (searchBtn) {
          searchBtn.style.removeProperty('display');
          searchBtn.removeAttribute('aria-hidden');
          searchBtn.removeAttribute('tabindex');
        }
        lightbox.classList.toggle('announced-mode', currentCategory === 'announced');
        lightbox.classList.remove('plan-to-watch-carousel');

        const lightboxDivision = getDivisionInfo(item);
        // Item aberto por link prequel/sequel: usa a cor da lista de origem dele
        // (ex: Plan to Watch), não a da aba onde o usuário estava.
        const relatedCategory = item.dataset && item.dataset.lightboxCategory;
        const lightboxAccent = (relatedCategory && CATEGORY_HOVER_COLOR[relatedCategory])
          || (lightboxDivision && lightboxDivision.color)
          || CATEGORY_HOVER_COLOR[currentCategory]
          || '#cbd5e1';
        lightbox.style.setProperty('--lb-accent', lightboxAccent);
        lightbox.style.setProperty('--lb-category', (relatedCategory && CATEGORY_HOVER_COLOR[relatedCategory]) || CATEGORY_HOVER_COLOR[currentCategory] || lightboxAccent);
        lightbox.style.setProperty('--lb-poster', `url("${String(src).replace(/"/g, '\\"')}")`);
        if (lightboxHeroRank) {
          // Watching Now / Plan to Watch / Incomplete / Announced usam apenas
          // a posição (01, 02, 03...), igual aos cards: sem # e sem Top 3 colorido.
          const plainNumberRank = ['watching', 'plan', 'incomplete', 'announced', 'upcoming'].includes(currentCategory);
          lightboxHeroRank.className = `poster-lightbox-hero-rank${plainNumberRank ? '' : searchRankBadgeClass(rankPos)}`;
          lightboxHeroRank.innerHTML = rankPos != null
            ? `${plainNumberRank ? '' : '<span class="poster-lightbox-hero-rank-hash">#</span>'}<span>${String(rankPos).padStart(2, '0')}</span>`
            : `<span class="poster-lightbox-hero-rank-label">${escapeHtml(CATEGORY_LABEL[currentCategory] || 'ANIME')}</span>`;
        }

        // Espaço reservado pro título não ficar por baixo do número no
        // layout mobile (onde o rank fica sobreposto à própria área do
        // título via position:absolute — ver CSS). Mede a largura real
        // do rank (varia com dígitos/viewport) em vez de um valor fixo.
        if (lightboxHeroRank) {
          const measureHeroRankWidth = () => {
            const w = lightboxHeroRank.offsetWidth;
            if (w > 0) lightbox.style.setProperty('--lb-hero-rank-w', `${w}px`);
            // Mobile: o número fica alinhado com a 1ª linha do nome; o resto
            // do nome completa embaixo (recuo só na 1ª linha, via text-indent).
            const th = lightboxTitle ? lightboxTitle.offsetHeight : 0;
            if (th > 0) {
              const cs = getComputedStyle(lightboxTitle);
              let lh = parseFloat(cs.lineHeight);
              if (!(lh > 0)) lh = (parseFloat(cs.fontSize) || 20) * 1.08;
              const bottom = Math.max(1, Math.round(th - lh));
              lightbox.style.setProperty('--lb-rank-bottom', `${bottom}px`);
            }
          };
          measureHeroRankWidth();
          // Pode estar sem layout ainda (lightbox fechado / fonte carregando):
          // mede de novo no próximo frame, quando as fontes terminarem e
          // sempre que o título mudar de tamanho (nº de linhas).
          requestAnimationFrame(() => { measureHeroRankWidth(); requestAnimationFrame(measureHeroRankWidth); });
          if (document.fonts && document.fonts.ready) document.fonts.ready.then(measureHeroRankWidth);
          if (lightboxTitle && typeof ResizeObserver !== 'undefined') {
            if (lightboxTitle._heroRankRO) lightboxTitle._heroRankRO.disconnect();
            lightboxTitle._heroRankRO = new ResizeObserver(measureHeroRankWidth);
            lightboxTitle._heroRankRO.observe(lightboxTitle);
          }
        }

        if (lightboxSimpleLink) {
          lightboxSimpleLink.innerHTML = '';
        }

        if (lightboxSimpleCategory || lightboxMediaCategory) {
          const baseLabel = CATEGORY_LABEL[currentCategory] || '';
          const division = getDivisionInfo(item);
          const categoryHtml = division
            ? `${escapeHtml(baseLabel)} <span class="simple-category-division" style="color:${division.color || 'var(--text)'}">${escapeHtml(division.text)}</span>`
            : escapeHtml(baseLabel);
          if (lightboxSimpleCategory) lightboxSimpleCategory.innerHTML = categoryHtml;
          if (lightboxMediaCategory) lightboxMediaCategory.innerHTML = '';
        }
        if (lightboxSimpleCaption) {
          const plainNumberRank = ['watching', 'plan', 'incomplete', 'announced', 'upcoming'].includes(currentCategory);
          lightboxSimpleCaption.innerHTML =
            (rankPos != null ? `<span class="poster-lightbox-rank">${plainNumberRank ? '' : '#'}${String(rankPos).padStart(2, '0')}</span>` : '') +
            `<span class="poster-lightbox-simple-title">${escapeHtml(title)}</span>`;
        }

        // O botão de volume só existe visualmente nos pôsteres que têm
        // efeito sonoro. O estado mudo, porém, é compartilhado por todos.
        if (randomizerLightboxBtn) {
          const showRandomizerButton = !!randomPlanNavigationLocked && hasMultipleRandomPlanItems();
          randomizerLightboxBtn.classList.toggle('visible', showRandomizerButton);
          randomizerLightboxBtn.setAttribute('aria-hidden', showRandomizerButton ? 'false' : 'true');
          randomizerLightboxBtn.tabIndex = showRandomizerButton ? 0 : -1;
        }

        if (soundBtn) {
          const hasSoundEffect = itemHasPosterSound(item);
          soundBtn.classList.toggle('visible', hasSoundEffect);
          soundBtn.setAttribute('aria-hidden', hasSoundEffect ? 'false' : 'true');
          soundBtn.tabIndex = hasSoundEffect ? 0 : -1;
          const sfxPanel = newPosterTabPanel?.querySelector('.new-posterlightbox-sfx-panel');
          if (sfxPanel) sfxPanel.classList.toggle('is-hidden', !hasSoundEffect);
          updatePosterSoundButton();
        }

        const wasRezero = currentItem && REZERO_IDS.includes(currentItem.id);
        const isRezero = REZERO_IDS.includes(item.id);
        if (wasRezero && currentItem !== item) {
          // Trocando pra outro item com o mesmo som (ex: re-zero -> re-zero-4):
          // reinicia na hora, igual sempre foi. Trocando pra um item SEM
          // esse som: fade-out suave, igual ao que já acontecia ao fechar
          // o lightbox.
          isRezero ? stopAudioInstantly(rezeroSound) : fadeOutAudio(rezeroSound);
        }
        if (isRezero && currentItem !== item && !posterSoundPaused) {
          try {
            rezeroSound.play().catch(() => {});
          } catch (e) {}
        }

        const wasJjk = currentItem && JJK_IDS.includes(currentItem.id);
        const isJjk = JJK_IDS.includes(item.id);
        if (wasJjk && currentItem !== item) {
          isJjk ? stopAudioInstantly(jjkSound) : fadeOutAudio(jjkSound);
        }
        if (isJjk && currentItem !== item && !posterSoundPaused) {
          try {
            jjkSound.currentTime = 0;
            jjkSound.play().catch(() => {});
          } catch (e) {}
        }

        const wasAot = currentItem && AOT_IDS.includes(currentItem.id);
        const isAot = AOT_IDS.includes(item.id);
        if (wasAot && currentItem !== item) {
          isAot ? stopAudioInstantly(aotSound) : fadeOutAudio(aotSound);
        }
        if (isAot && currentItem !== item && !posterSoundPaused) {
          try {
            aotSound.currentTime = 0;
            aotSound.play().catch(() => {});
          } catch (e) {}
        }

        const wasOnePiece = currentItem && ONE_PIECE_IDS.includes(currentItem.id);
        const isOnePiece = ONE_PIECE_IDS.includes(item.id);
        if (wasOnePiece && currentItem !== item) {
          isOnePiece ? stopAudioInstantly(onePieceSound) : fadeOutAudio(onePieceSound);
        }
        if (isOnePiece && currentItem !== item && !posterSoundPaused) {
          try {
            onePieceSound.currentTime = 0;
            onePieceSound.play().catch(() => {});
          } catch (e) {}
        }

        const wasCsm = currentItem && CSM_IDS.includes(currentItem.id);
        const isCsm = CSM_IDS.includes(item.id);
        if (wasCsm && currentItem !== item) {
          isCsm ? stopAudioInstantly(csmSound) : fadeOutAudio(csmSound);
        }
        if (isCsm && currentItem !== item && !posterSoundPaused) {
          try {
            csmSound.currentTime = 0;
            csmSound.play().catch(() => {});
          } catch (e) {}
        }

        const wasCodeGeass = currentItem && CODE_GEASS_IDS.includes(currentItem.id);
        const isCodeGeass = CODE_GEASS_IDS.includes(item.id);
        if (wasCodeGeass && currentItem !== item) {
          isCodeGeass ? stopAudioInstantly(codeGeassSound) : fadeOutAudio(codeGeassSound);
        }
        if (isCodeGeass && currentItem !== item && !posterSoundPaused) {
          try {
            codeGeassSound.currentTime = 0;
            codeGeassSound.play().catch(() => {});
          } catch (e) {}
        }

        const wasCyber = currentItem && CYBER_IDS.includes(currentItem.id);
        const isCyber = CYBER_IDS.includes(item.id);
        if (wasCyber && currentItem !== item) {
          isCyber ? stopAudioInstantly(cyberSound) : fadeOutAudio(cyberSound);
        }
        if (isCyber && currentItem !== item && !posterSoundPaused) {
          try {
            cyberSound.currentTime = 0;
            cyberSound.play().catch(() => {});
          } catch (e) {}
        }

        const wasHxh = currentItem && HXH_IDS.includes(currentItem.id);
        const isHxh = HXH_IDS.includes(item.id);
        if (wasHxh && currentItem !== item) {
          isHxh ? stopAudioInstantly(hxhSound) : fadeOutAudio(hxhSound);
        }
        if (isHxh && currentItem !== item && !posterSoundPaused) {
          try {
            hxhSound.currentTime = 0;
            hxhSound.play().catch(() => {});
          } catch (e) {}
        }

        const wasOshiNoKo = currentItem && OSHI_NO_KO_IDS.includes(currentItem.id);
        const isOshiNoKo = OSHI_NO_KO_IDS.includes(item.id);
        if (wasOshiNoKo && currentItem !== item) {
          isOshiNoKo ? stopAudioInstantly(oshiNoKoSound) : fadeOutAudio(oshiNoKoSound);
        }
        if (isOshiNoKo && currentItem !== item && !posterSoundPaused) {
          try {
            oshiNoKoSound.currentTime = 0;
            oshiNoKoSound.play().catch(() => {});
          } catch (e) {}
        }

        const wasMushokuTensei = currentItem && MUSHOKU_TENSEI_IDS.includes(currentItem.id);
        const isMushokuTensei = MUSHOKU_TENSEI_IDS.includes(item.id);
        if (wasMushokuTensei && currentItem !== item) {
          isMushokuTensei ? stopAudioInstantly(mushokuTenseiSound) : fadeOutAudio(mushokuTenseiSound);
        }
        if (isMushokuTensei && currentItem !== item && !posterSoundPaused) {
          try {
            mushokuTenseiSound.currentTime = 0;
            mushokuTenseiSound.play().catch(() => {});
          } catch (e) {}
        }

        if (currentItem !== item) resetPosterSoundRate();
        currentItem = item;

        // Mostra o atalho do calendário somente para animes que fazem
        // parte do release calendar. O ID real do anime fica salvo no
        // próprio botão para o clique conseguir localizar calendar-<id>.
        if (calendarBtn) {
          const animeId = item.getAttribute('data-calendar-target') || item.id || '';
          const calendarItems = (typeof rawReleaseCalendarData !== 'undefined' && Array.isArray(rawReleaseCalendarData))
            ? rawReleaseCalendarData
            : [];
          const isInCalendar = !!animeId && calendarItems.some(calendarItem =>
            calendarItem && calendarItem.releaseDay && calendarItem.id === animeId
          );

          calendarBtn.classList.toggle('visible', isInCalendar);
          calendarBtn.dataset.animeId = isInCalendar ? animeId : '';
          calendarBtn.setAttribute('aria-hidden', isInCalendar ? 'false' : 'true');
          calendarBtn.tabIndex = isInCalendar ? 0 : -1;
        }

        setLightboxPosterInstantly(item, src, title, preserveCategoryPreviewForNextItem);
        updatePosterSoundPlayer(item, src);
        if (lightboxTitle) {
          lightboxTitle.innerHTML = escapeHtml(title);
        }
        updateJpNameButton(item, title);
        if (lightboxList) {
          const division = getDivisionInfo(item);
          const tags = getMembershipTags(item.id);
          const accentColor = (division && division.color) || (tags[0] && tags[0].color) || null;
          lightboxList.style.setProperty('--list-color', accentColor || 'var(--glow-accent)');

          // No card de "Announced Sequels", a subdivisão "Watched Animes" é
          // redundante (o próprio contexto já indica isso) e não deve
          // aparecer como tag verde no modal — some só ela, mantendo as
          // demais divisões (ex: "Summer Season 2026") normalmente.
          const hideDivision = division && division.text === ANNOUNCED_GROUP_LABELS.watched.text;
          // Quando a subdivisão é "Watching Now" (dentro de Announced
          // Sequels), o anime em questão já está sendo assistido (existe
          // uma entrada correspondente em "Watching Now") — nesse caso, em
          // vez do texto genérico e sem clique, funde a tag "Watching
          // Now" com a divisão de temporada dele lá na Watching Now
          // (ex: "Non-Seasonal Anime", "Summer Season 2026") num único
          // botão "Watching Now: <divisão>" (cada metade com sua cor),
          // que leva direto pro card correspondente.
          const isUnwatchedDivision = division && (division.text === ANNOUNCED_GROUP_LABELS.watching.text || division.text === ANNOUNCED_GROUP_LABELS.planning.text);

          // Se o mesmo ID também existe em Watching Now, a tag "Watching Now"
          // sempre carrega junto a temporada real dessa entrada, inclusive
          // quando o lightbox foi aberto pelo MyRanks. Assim, em vez de só
          // "WATCHING NOW", aparece por exemplo
          // "WATCHING NOW: SUMMER SEASON 2026", com o mesmo visual usado
          // no próprio poster lightbox do Watching Now.
          const watchingTag = tags.find(t => t.key === 'watching');
          let watchingEntry = watchingTag
            ? watchingData.find(a => a.id === item.id)
            : null;

          // Mantém o fallback por título no caso especial de Announced
          // Sequels, onde entradas antigas podem não compartilhar o ID.
          if (!watchingEntry && isUnwatchedDivision) {
            watchingEntry = watchingData.find(a => a.id === item.id)
              || watchingData.find(a => a.title === title);
          }

          let mergedWatchingTagHtml = '';
          let effectiveTags = tags;
          if (watchingEntry) {
            effectiveTags = tags.filter(t => t.key !== 'watching');
            const seasonKey = watchingEntry.season || null;
            const seasonLabel = seasonKey
              ? (WATCHING_SEASON_LABELS[seasonKey] || { text: seasonKey, color: 'var(--muted)' })
              : WATCHING_NO_SEASON_LABEL;
            const watchingColor = (watchingTag && watchingTag.color) || CATEGORY_HOVER_COLOR.watching || 'var(--glow-accent)';
            const seasonColor = seasonLabel.color || 'var(--glow-accent)';
            const mobileWatchingLabel = !seasonKey || String(seasonLabel.text).trim().toLowerCase() === 'non-seasonal anime'
              ? 'Watching Now'
              : seasonLabel.text;
            mergedWatchingTagHtml = `<button type="button" class="list-tag list-tag-split" data-mode="watching" data-target-id="${escapeHtml(watchingEntry.id)}" data-mobile-label="${escapeHtml(mobileWatchingLabel)}" style="--tag-color:${watchingColor};--tag-color-2:${seasonColor}"><span class="list-tag-bg" aria-hidden="true"></span><span class="list-tag-part">Watching Now:</span><span class="list-tag-part">${escapeHtml(seasonLabel.text)}</span></button>`;
          } else if (watchingTag && division && !hideDivision) {
            // Fallback para o card aberto diretamente em Watching Now caso
            // a entrada não seja encontrada no array por algum motivo.
            effectiveTags = tags.filter(t => t.key !== 'watching');
            const watchingColor = watchingTag.color || CATEGORY_HOVER_COLOR.watching || 'var(--glow-accent)';
            const seasonColor = division.color || 'var(--glow-accent)';
            const divisionText = String(division.text || '').trim();
            const mobileWatchingLabel = divisionText.toLowerCase() === 'non-seasonal anime'
              ? 'Watching Now'
              : divisionText;
            mergedWatchingTagHtml = `<button type="button" class="list-tag list-tag-split" data-mode="watching" data-target-id="${escapeHtml(item.id)}" data-mobile-label="${escapeHtml(mobileWatchingLabel)}" style="--tag-color:${watchingColor};--tag-color-2:${seasonColor}"><span class="list-tag-bg" aria-hidden="true"></span><span class="list-tag-part">Watching Now:</span><span class="list-tag-part">${escapeHtml(division.text)}</span></button>`;
          }

          // Rewatch no lightbox do Watching Now (mobile): a tag principal vira
          // "Rewatching Now" e ocupa a primeira linha (100%), no lugar do All Animes.
          const isRewatchingNow = !!mergedWatchingTagHtml && (() => {
            const isRw = a => !!a && (a.rewatch === true || /rewatch-icon|\(\s*rw\s*\)/i.test(String(a.info || '')));
            return isRw(watchingEntry)
              || isRw(watchingData.find(a => a.id === item.id))
              || isRw(animeData.find(a => a.id === item.id))
              || !!item.querySelector('.rewatch-icon');
          })();
          // O texto "Rewatching Now" vale em todas as listas; a tag na primeira linha
          // (mobile) só no lightbox aberto pelo Watching Now.
          const isRewatchingNowView = isRewatchingNow && currentCategory === 'watching';
          if (isRewatchingNow) {
            mergedWatchingTagHtml = mergedWatchingTagHtml
              .replace('class="list-tag list-tag-split"', 'class="list-tag list-tag-split list-tag-rewatching' + (isRewatchingNowView ? ' list-tag-rewatching-first' : '') + '"')
              .replace('<span class="list-tag-part">Watching Now:</span>', '<span class="list-tag-part">Rewatching Now:</span>')
              .replace(/data-mobile-label="([^"]*)"/, (m, label) => 'data-mobile-label="' + (label === 'Watching Now' ? 'Rewatching Now' : label) + '"');
          }

          // Announced Sequels: uma entrada gera a tag combinada padrão.
          // Quando um anime tem várias entradas no Next Season Map (ex.:
          // One Piece e One Piece #2), o All Ranking mostra uma tag por data,
          // agrupadas numa única pill com a largura equivalente a duas tags.
          let mergedAnnouncedTagHtml = '';
          let combinedAnnouncedTagsHtml = '';
          let announcedDivision = (currentCategory === 'announced') ? division : null;
          const announcedMergeTag = effectiveTags.find(t => t.key === 'announced') || null;
          const announcedKeysForItem = getAnnouncedKeys(item.id);
          const explicitAnnouncedKey = item.getAttribute('data-ns-key') || '';
          const showAllAnnouncedEntries = Boolean(
            announcedMergeTag && announcedKeysForItem.length > 1
          );

          if (showAllAnnouncedEntries) {
            const annTextColor = announcedMergeTag.color || CATEGORY_HOVER_COLOR.announced || '#34d399';
            const annLabel = String(announcedMergeTag.label || CATEGORY_LABEL.announced || 'Announced Sequels').replace(/:\s*$/, '');
            effectiveTags = effectiveTags.filter(t => t.key !== 'announced');
            const announcedParts = announcedKeysForItem.map(key => {
              const group = getAnnouncedDateGroup(key);
              const annColor = group.color || announcedMergeTag.color || 'var(--glow-accent)';
              // No mobile, cada metade mostra só a data para caber dentro
              // da própria célula; no desktop, o rótulo completo continua visível.
              return `<button type="button" class="list-tag list-tag-split list-tag-announced-merged" data-mode="announced" data-target-id="${escapeHtml((announcedMergeTag && announcedMergeTag.targetId) || item.id)}" data-ns-key="${escapeHtml(key)}" data-mobile-label="${escapeHtml(annLabel + ': ' + group.label)}" style="--tag-color:${annColor};--tag-color-2:${annTextColor}"><span class="list-tag-bg" aria-hidden="true"></span><span class="list-tag-part">${escapeHtml(annLabel)}:</span><span class="list-tag-part">${escapeHtml(group.label)}</span></button>`;
            });
            if (announcedParts.length > 1) {
              combinedAnnouncedTagsHtml = `<span class="list-tag list-tag-combined list-tag-combined--announced" style="--announced-count:${announcedParts.length};--tag-color:${announcedMergeTag.color || CATEGORY_HOVER_COLOR.announced || '#34d399'}">${announcedParts.join('')}</span>`;
            } else {
              mergedAnnouncedTagHtml = announcedParts[0] || '';
            }
          } else {
            // Padrão para uma única entrada ou quando o lightbox foi aberto
            // diretamente por um card específico de Announced Sequels.
            let selectedAnnouncedKey = explicitAnnouncedKey || (nextSeasonMap[item.id] ? item.id : '');
            if (!announcedDivision && announcedMergeTag) {
              const preferredKey = getPreferredAnnouncedKey(
                item.id,
                announcedKeysForItem,
                explicitAnnouncedKey
              );
              selectedAnnouncedKey = preferredKey || selectedAnnouncedKey;
              let group = preferredKey ? getAnnouncedDateGroup(preferredKey) : null;
              if (!group && announcedKeysForItem.length) {
                const groups = announcedKeysForItem.map(k => getAnnouncedDateGroup(k));
                group = groups.reduce((a, b) => (b.sortKey < a.sortKey ? b : a));
              }
              if (group) announcedDivision = { text: group.label, color: group.color };
            }
            if (announcedDivision && announcedMergeTag) {
              const division = announcedDivision;
              const annColor = division.color || announcedMergeTag.color || 'var(--glow-accent)';
              const annTextColor = announcedMergeTag.color || CATEGORY_HOVER_COLOR.announced || '#34d399';
              const annLabel = String(announcedMergeTag.label || CATEGORY_LABEL.announced || 'Announced Sequels').replace(/:\s*$/, '');
              effectiveTags = effectiveTags.filter(t => t.key !== 'announced');
              mergedAnnouncedTagHtml = `<button type="button" class="list-tag list-tag-split list-tag-announced-merged" data-mode="announced" data-target-id="${escapeHtml((announcedMergeTag && announcedMergeTag.targetId) || item.id)}" data-ns-key="${escapeHtml(selectedAnnouncedKey)}" data-mobile-label="${escapeHtml(annLabel + ': ' + division.text)}" style="--tag-color:${annColor};--tag-color-2:${annTextColor}"><span class="list-tag-bg" aria-hidden="true"></span><span class="list-tag-part">${escapeHtml(annLabel)}:</span><span class="list-tag-part">${escapeHtml(division.text)}</span></button>`;
            }
          }

          const tagToHtml = t => `<button type="button" class="list-tag" data-mode="${t.key}" data-target-id="${escapeHtml(t.targetId || item.id)}" style="--tag-color:${t.color || 'var(--glow-accent)'}"><span class="list-tag-bg" aria-hidden="true"></span><span class="list-tag-content">${t.position != null ? `<span class="list-tag-rank${t.key === 'all' ? ' list-tag-rank--all' : ''}">#${t.position}</span>` : ''}<span class="list-tag-name">${escapeHtml(t.label)}</span></span></button>`;

          // Peak Episodes: quando o mesmo anime tem dois (ou mais)
          // episódios favoritos, eles viram UMA única pill visual, com
          // largura equivalente à soma das pills que existiriam separadas.
          // Cada metade continua sendo um botão independente, preservando
          // o clique que leva exatamente ao episódio correspondente.
          const renderTagSequence = (tagList) => {
            const parts = [];
            let i = 0;
            while (i < tagList.length) {
              const tag = tagList[i];
              if (tag.key === 'favEpisodes') {
                const group = [];
                while (i < tagList.length && tagList[i].key === 'favEpisodes') {
                  group.push(tagList[i]);
                  i += 1;
                }
                if (group.length > 1) {
                  const count = group.length;
                  parts.push(
                    `<span class="list-tag list-tag-combined list-tag-combined--fav-episodes" style="--fav-count:${count};--tag-color:${group[0].color || 'var(--glow-accent)'}">` +
                    group.map(tagToHtml).join('') +
                    `</span>`
                  );
                } else {
                  parts.push(tagToHtml(group[0]));
                }
                continue;
              }
              parts.push(tagToHtml(tag));
              i += 1;
            }
            return parts.join('<span class="list-sep"></span>');
          };

          // O Watching Now mesclado com a temporada precisa respeitar a mesma
          // hierarquia das outras tags, em vez de ser forçado para o início.
          // Esta tabela fica local a este bloco porque LIGHTBOX_TAG_ORDER,
          // usado na coleta das tags, pertence ao escopo daquela função.
          const renderedLightboxTagOrder = {
            all: 0,
            romance: 10,
            isekai: 10,
            sports: 10,
            mecha: 10,
            favEpisodes: 20,
            watching: 30,
            plan: 40,
            announced: 50,
            upcoming: 55,
            incomplete: 60
          };
          const watchingOrder = renderedLightboxTagOrder.watching;
          const beforeWatching = effectiveTags.filter(t =>
            (renderedLightboxTagOrder[t.key] ?? 999) < watchingOrder
          );
          const afterWatching = effectiveTags.filter(t =>
            (renderedLightboxTagOrder[t.key] ?? 999) >= watchingOrder
          );
          const orderedTagParts = [
            renderTagSequence(beforeWatching),
            ...(mergedWatchingTagHtml ? [mergedWatchingTagHtml] : []),
            renderTagSequence(afterWatching.filter(t => (renderedLightboxTagOrder[t.key] ?? 999) < renderedLightboxTagOrder.announced)),
            ...(mergedAnnouncedTagHtml ? [mergedAnnouncedTagHtml] : []),
            ...(combinedAnnouncedTagsHtml ? [combinedAnnouncedTagsHtml] : []),
            renderTagSequence(afterWatching.filter(t => (renderedLightboxTagOrder[t.key] ?? 999) >= renderedLightboxTagOrder.announced))
          ].filter(Boolean);
          const tagsHtml = orderedTagParts.join('<span class="list-sep"></span>');

          // Upcoming Animes já possui uma tag de categoria própria (a pill
          // verde com o fundo decorativo). A divisão do cabeçalho repetia
          // o mesmo texto como uma segunda faixa lisa; mantém apenas a pill.
          const isUpcomingDuplicateDivision = division
            && String(division.text).trim() === String(CATEGORY_LABEL.upcoming || 'Upcoming Animes').trim();
          const divisionHtml = (division && !hideDivision && !isUpcomingDuplicateDivision && !isUnwatchedDivision && !watchingEntry && !mergedWatchingTagHtml && !((mergedAnnouncedTagHtml || combinedAnnouncedTagsHtml) && currentCategory === 'announced'))
            ? `<span class="list-sep"></span><span class="list-division"><span class="list-tag-name">${escapeHtml(division.text)}</span></span>`
            : '';

          lightboxList.classList.remove('no-division');
          // A lista fica duplicada (2 cópias idênticas lado a lado) pra
          // viabilizar o carrossel infinito só no mobile (ver CSS
          // ".poster-lightbox-list-track"): a animação anda exatamente
          // metade da largura (a largura de UMA cópia) e reinicia sem
          // deixar costura visível. No desktop a 2ª cópia (aria-hidden)
          // fica escondida via CSS e tudo continua igual a antes.
          // Plan to Watch: 1 tag = estática centralizada; 2+ tags = carrossel.
          const planToWatchTagCount = (mergedWatchingTagHtml ? 1 : 0) + (combinedAnnouncedTagsHtml ? 1 : 0) + (mergedAnnouncedTagHtml ? 1 : 0) + effectiveTags.length;
          lightbox.classList.toggle('plan-to-watch-carousel', isPlanToWatch && planToWatchTagCount > 1);

          const listContent = tagsHtml + divisionHtml;
          lightboxList.innerHTML = listContent
            ? `<div class="poster-lightbox-list-track"><div class="poster-lightbox-list-group">${listContent}</div><div class="poster-lightbox-list-group" aria-hidden="true">${listContent}</div></div>`
            : '';
          requestAnimationFrame(() => requestAnimationFrame(updateWatchingFullLabel));

          // Mobile: quando existem exatamente 3 tags de ranking,
          // "All Animes" fica sempre sozinha em cima e as outras duas
          // dividem a linha inferior. A classe só ganha efeito dentro
          // do media query mobile, então o desktop permanece intacto.
          lightboxList.classList.remove('has-three-ranking-tags');
          lightboxList.querySelectorAll('.list-tag-mobile-wide').forEach(tag => {
            tag.classList.remove('list-tag-mobile-wide');
          });

          const primaryTagGroup = lightboxList.querySelector('.poster-lightbox-list-group:not([aria-hidden="true"])');
          const primaryRankingTags = primaryTagGroup
            ? Array.from(primaryTagGroup.querySelectorAll(':scope > .list-tag:not(.list-tag-announced-merged):not(.list-tag-combined--announced)'))
            : [];

          if (primaryRankingTags.length === 3) {
            const allAnimesTagIndex = primaryRankingTags.findIndex(tag => tag.dataset.mode === (isRewatchingNowView ? 'watching' : 'all'));

            if (allAnimesTagIndex !== -1) {
              lightboxList.classList.add('has-three-ranking-tags');
              lightboxList.querySelectorAll('.poster-lightbox-list-group').forEach(group => {
                const groupTags = Array.from(group.querySelectorAll(':scope > .list-tag'));
                if (groupTags[allAnimesTagIndex]) {
                  groupTags[allAnimesTagIndex].classList.add('list-tag-mobile-wide');
                }
              });
            }
          }

          // O cursor pode continuar parado na mesma coordenada após a troca
          // de anime; pointerover nem sempre dispara para o novo botão. Reavalia
          // o hover após o DOM atualizar e aplica diretamente a prévia do novo
          // anime, sem mostrar antes o seu pôster original.
          if (preserveCategoryPreviewForNextItem) {
            requestAnimationFrame(() => {
              if (currentItem !== item || !lightbox.classList.contains('open')) return;
              const hoveredCategoryTag = getCategoryTagAtPointer();
              if (hoveredCategoryTag) {
                categoryTagPreviewMode = hoveredCategoryTag.dataset.mode || '';
                if (previewCategoryTagPosterFromRenderer) {
                  previewCategoryTagPosterFromRenderer(hoveredCategoryTag);
                }
              } else {
                categoryTagPreviewActive = false;
                categoryTagPreviewMode = '';
                categoryTagPreviewToken++;
                setLightboxPosterInstantly(item, src, title);
              }
            });
          }
        }
        if (lightboxCharacters) {
          lightboxCharacters.innerHTML = '';
          if (typeof trueCharactersData !== 'undefined') {
            const sourceAnime = animeData.find(anime => anime.id === item.id)
              || animeData.find(anime => normalizeAnimeLookupTitle(anime.title) === normalizeAnimeLookupTitle(title));
            const related = trueCharactersData
              .map((character, index) => ({ character, position: index + 1 }))
              .filter(({ character }) => {
                const origin = findAllAnimeForCharacter(character.info);
                return origin && sourceAnime && origin.id === sourceAnime.id;
              });
            if (related.length) {
              lightboxCharacters.innerHTML = '<button type="button" class="poster-lightbox-characters-label" aria-label="Abrir lista True Characters">TRUE CHARACTERS</button>'
                + '<div class="poster-lightbox-characters-grid">'
                + related.map(({ character, position }) =>
                  `<button type="button" class="poster-lightbox-character-link${position === 1 ? ' rank-gold' : position === 2 ? ' rank-silver' : position === 3 ? ' rank-bronze' : ''}" data-character-id="${escapeHtml(character.id)}" aria-label="Ver ${escapeHtml(character.title)} em True Characters"><img class="poster-lightbox-character-img" src="${escapeHtml(character.img || '')}" alt="" loading="lazy" decoding="async"><span class="poster-lightbox-character-text"><span class="poster-lightbox-character-name">${escapeHtml(character.title)}</span></span><span class="poster-lightbox-character-rank" aria-hidden="true">#${String(position).padStart(2, '0')}</span></button>`
                ).join('') + '</div>';
            }
          }
        }
        if (lightboxAnnounce) {
          const ns = sequelInfo;
          if (ns && ns.info) {
            const lines = String(ns.info).split(/<\/br>|<br\s*\/?>/i).map(s => s.trim()).filter(Boolean);
            lightboxAnnounce.innerHTML = `<span class="announce-line">${formatNextSeasonText(escapeHtml(lines.join('  •  ')))}</span>`;
          } else {
            lightboxAnnounce.innerHTML = '';
          }
        }

        if (lightboxInfo) {
          const source = animeData.find(a => a.id === item.id)
            || watchingData.find(a => a.id === item.id)
            || planToWatchData.find(a => a.id === item.id)
            || upcomingAnimeData.find(a => a.id === item.id);
          if (source && source.info) {
            const cleanedInfo = String(source.info)
              .replace(/[-–:]?\s*Progress:\s*(?:\d+|-)\s*\/\s*(?:\d+|-)\s*/gi, '')
              .trim();
            const infoLines = cleanedInfo.split(/<\/br>|<br\s*\/?>/i).map(s => s.trim()).filter(Boolean);
            // Todas as linhas ficam na mesma linha, separadas por " - "
            // (ex: "3 temporadas: 59 episódios - Movie: 1h45m"), no desktop e no
            // mobile. Só quebra se não couber na largura.
            // No mobile, a linha do filme ("Movie: ...") quebra para baixo;
            // no desktop continua tudo na mesma linha (ver CSS .info-line-*).
            lightboxInfo.innerHTML = infoLines.map((line, i) => {
              if (i === 0) return line;
              return /^(movies?|filmes?)\b/i.test(line)
                ? `<span class="info-line-sep"> - </span><br class="info-line-br">${line}`
                : ` - ${line}`;
            }).join('');
          } else {
            lightboxInfo.innerHTML = '';
          }
          // Prequel / Sequel: campos opcionais "prequel" e "sequel" no info.js
          // (string ou array de títulos). Clicar abre a busca com esse nome.
          if (source) {
            const relToList = v => (Array.isArray(v) ? v : (v ? [v] : [])).filter(Boolean);
            const relRows = [
              ['Prequel', relToList(source.prequel)],
              ['Sequel', relToList(source.sequel)]
            ].filter(([, titles]) => titles.length);
            if (relRows.length) {
              lightboxInfo.innerHTML += '<span class="info-related">' + relRows.map(([label, titles]) =>
                '<span class="info-related-row"><span class="info-related-label">' + label + (titles.length > 1 ? 's' : '') + ':</span> '
                + titles.map(t => {
                  const entry = findRelatedEntry(t);
                  const color = entry && CATEGORY_HOVER_COLOR[entry.mode];
                  return '<button type="button" class="info-related-link" data-related-title="' + escapeHtml(t) + '"' + (color ? ' style="color:' + color + '"' : '') + '>' + escapeHtml(t) + '</button>';
                }).join('<span class="info-related-sep">, </span>')
                + '</span>'
              ).join('') + '</span>';
            }
          }
        }

        if (isUpcoming) renderUpcomingMeta(item.id, watchNowMalUrl);
        else renderMeta(item.id, isRichPanel, watchNowMalUrl, isWatchingNow || isPlanToWatch);
        renderMalScores(item.id, isRichPanel, animePlanetUrl, crunchyrollUrl, watchNowMalUrl, netflixUrl, isPlanToWatch);
        renderFillers(item.id, isPlanToWatch);
        syncNewPosterStyleContent();
        updateNewPosterStyleAvailability(item);
      }

      // ── Troca de item dentro do lightbox: 100% instantâneo ──
      // O conteúdo muda no mesmo frame do input, sem nenhuma
      // animação/fade por cima. Zero delay.
      function swapItem(nextItem) {
        closeImageZoom();
        // A troca precisa acontecer no próprio evento do clique/toque.
        // Esperar frames aqui deixava o lightbox aparentemente travado,
        // principalmente no mobile, quando o usuário passava rápido
        // pelas setas ou pelo swipe.
        pendingItem = null;
        ++lightboxRenderToken;
        showItem(nextItem);
        if (lightboxFigure) lightboxFigure.scrollTop = 0;
        requestAnimationFrame(updateLightboxScrollIndicator);
        if (nextItem && nextItem.dataset && nextItem.dataset.seasonRankMalLabel) {
          requestAnimationFrame(() => requestAnimationFrame(() => focusSeasonRankMalEntry(nextItem)));
        }
      }

      function navigate(step) {
        if (randomPlanNavigationLocked) return;
        if (randomPlanNavigation) {
          if (step < 0 && randomPlanHistoryIndex > 0) {
            randomPlanHistoryIndex--;
            swapItem(randomPlanHistory[randomPlanHistoryIndex]);
            return;
          }
          if (step > 0 && randomPlanHistoryIndex < randomPlanHistory.length - 1) {
            randomPlanHistoryIndex++;
            swapItem(randomPlanHistory[randomPlanHistoryIndex]);
            return;
          }
          const nextRandomItem = pickRandomPlanItem(pendingItem || currentItem);
          if (nextRandomItem) {
            randomPlanHistory = randomPlanHistory.slice(0, randomPlanHistoryIndex + 1);
            randomPlanHistory.push(nextRandomItem);
            randomPlanHistoryIndex++;
          }
          if (nextRandomItem) swapItem(nextRandomItem);
          return;
        }
        if (altOnlyNavHeld || altOnlyNavSticky) { navigateAlternativeOnly(step); return; }
        const items = getVisibleItems();
        const activeItem = pendingItem || currentItem;
        if (!items.length || !activeItem) return;
        const idx = items.indexOf(activeItem);
        if (idx === -1) return;
        const nextIdx = (idx + step + items.length) % items.length;
        swapItem(items[nextIdx]);
      }

      const DEFAULT_PAGE_TITLE = document.title;

      // ── Carrossel (marquee) no título da aba ──
      // Quando o nome do anime + prefixo passa do tamanho definido, o
      // título rola uma vez da esquerda pra direita (revelando o texto
      // até o fim) e depois para, voltando a ficar parado no começo.
      const TITLE_MARQUEE_MAX_LEN = 24;
      const TITLE_MARQUEE_GAP = '        '; // espaço em branco no fim, antes de parar
      const TITLE_MARQUEE_SPEED_MS = 350;
      let titleMarqueeInterval = null;

      function stopTitleMarquee() {
        if (titleMarqueeInterval) {
          clearInterval(titleMarqueeInterval);
          titleMarqueeInterval = null;
        }
      }

      function setPageTitle(fullTitle) {
        stopTitleMarquee();
        if (!fullTitle || fullTitle.length <= TITLE_MARQUEE_MAX_LEN) {
          document.title = fullTitle || DEFAULT_PAGE_TITLE;
          return;
        }
        const scrollText = fullTitle + TITLE_MARQUEE_GAP;
        const maxPos = scrollText.length - TITLE_MARQUEE_MAX_LEN;
        let pos = 0;
        document.title = scrollText.slice(0, TITLE_MARQUEE_MAX_LEN);
        titleMarqueeInterval = setInterval(() => {
          pos++;
          if (pos > maxPos) {
            stopTitleMarquee();
            document.title = fullTitle.slice(0, TITLE_MARQUEE_MAX_LEN);
            return;
          }
          document.title = scrollText.slice(pos, pos + TITLE_MARQUEE_MAX_LEN);
        }, TITLE_MARQUEE_SPEED_MS);
      }

      function focusSeasonRankMalEntry(item) {
        const wantedLabel = String(item && item.dataset && item.dataset.seasonRankMalLabel || '').trim();
        if (!wantedLabel || !lightboxMal) return;

        const normalize = value => String(value || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/\s+/g, ' ')
          .trim();
        const wanted = normalize(wantedLabel);
        const rows = Array.from(lightboxMal.querySelectorAll('.rank-mal-row'));
        const targetRow = rows.find(row => {
          const label = row.querySelector('.rank-mal-season');
          return label && normalize(label.textContent) === wanted;
        });
        // .rank-mal-row usa display: contents em algumas combinações de
        // linhas; o retângulo dele fica zerado. Usa o conteúdo interno como
        // âncora real para que o scroll encontre a temporada em todos os layouts.
        const target = targetRow
          ? (targetRow.querySelector('.rank-mal-season') || targetRow.querySelector('.rank-mal-note'))
          : lightboxMal;
        const mobile = window.matchMedia('(max-width: 760px)').matches;
        const scrollHost = mobile
          ? lightboxFigure
          : lightbox.querySelector('.poster-lightbox-panel');
        if (!scrollHost || !target) return;

        lightboxMal.querySelectorAll('.season-rank-mal-focus').forEach(el => el.classList.remove('season-rank-mal-focus'));
        if (target) target.classList.add('season-rank-mal-focus');
        const targetNote = targetRow && targetRow.querySelector('.rank-mal-note');
        if (targetNote) targetNote.classList.add('season-rank-mal-focus');

        const hostRect = scrollHost.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const nextTop = scrollHost.scrollTop + targetRect.top - hostRect.top - 14;
        scrollHost.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
      }

      function openLightbox(item, options = {}) {
        // A rotação é controlada pela entrada/saída da lista, não pela
        // abertura ou fechamento do lightbox. Assim o pôster sempre combina
        // com a temporada que o card está mostrando.
        // Renderiza a imagem e os dados antes de abrir a camada, evitando
        // qualquer quadro vazio ou atraso perceptível na abertura.
        randomPlanNavigation = options.randomPlan === true;
        randomPlanNavigationLocked = options.randomPlan === true;
        if (randomizerLightboxBtn && !randomPlanNavigationLocked) {
          randomizerLightboxBtn.classList.remove('visible');
          randomizerLightboxBtn.setAttribute('aria-hidden', 'true');
          randomizerLightboxBtn.tabIndex = -1;
        }
        if (!randomPlanNavigation) {
          randomPlanHistory = [];
          randomPlanHistoryIndex = -1;
        }
        showItem(item);
        lightbox.classList.remove('mobile-pull-dragging', 'mobile-pull-rebounding', 'mobile-pull-closing', 'mobile-pull-closing-active');
        lightbox.style.removeProperty('--lb-pull-y');
        lightbox.style.removeProperty('--lb-pull-opacity');
        lightbox.classList.add('open');
        lightbox.setAttribute('aria-hidden', 'false');
        if (lightboxFigure) lightboxFigure.scrollTop = 0;
        requestAnimationFrame(updateLightboxScrollIndicator);
        lockBodyScroll();
        lastFocused = document.activeElement;
        closeBtn.focus();
        if (item && item.dataset && item.dataset.seasonRankMalLabel) {
          requestAnimationFrame(() => requestAnimationFrame(() => focusSeasonRankMalEntry(item)));
        }
      }

      // API interna usada por contextos que representam um anime fora da
      // lista principal, como True Characters.
      window.__openPosterLightboxForAnime = openLightbox;

      // ── Lightbox aberto sobrevive a reload (F5 / live reload) ──
      // Guarda qual anime estava aberto + posição de scroll da página e do
      // próprio lightbox. Fica só no sessionStorage: abrir o site de novo
      // (nova aba/visita) continua começando limpo.
      const LIGHTBOX_STATE_KEY = 'myanimerank_lightboxState';
      function saveLightboxStateNow() {
        try {
          const el = currentItem;
          if (!lightbox.classList.contains('open') || !el || !el.isConnected || !el.id || currentCategory === 'trueCharacters') {
            sessionStorage.removeItem(LIGHTBOX_STATE_KEY);
            return;
          }
          sessionStorage.setItem(LIGHTBOX_STATE_KEY, JSON.stringify({
            id: el.id,
            category: currentCategory,
            scrollY: __scrollLockY,
            figScroll: lightboxFigure ? lightboxFigure.scrollTop : 0,
            // Mantém a navegação filtrada aos pôsteres alternativos após F5.
            altOnlyNavigation: !!altOnlyNavSticky
          }));
        } catch (e) {}
      }
      window.addEventListener('beforeunload', saveLightboxStateNow, { passive: true });
      window.addEventListener('pagehide', saveLightboxStateNow, { passive: true });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') saveLightboxStateNow();
      });

      // Reaplica o título padrão da aba. Usado depois do history.go() interno
      // da camada "voltar": o navegador restaura o título gravado na entrada
      // antiga do histórico ("myhtml - anime"), então precisamos sobrescrever.
      window.__resetPageTitleIfClosed = function() {
        if (lightbox.classList.contains('open')) return;
        stopTitleMarquee();
        document.title = DEFAULT_PAGE_TITLE + '​';
        document.title = DEFAULT_PAGE_TITLE;
      };

      function closeLightbox(skipScrollRestore) {
        if (altOnlyNavSticky) setAlternativeOnlyNavigationMode(false, true);
        else altOnlyNavSticky = false;
        const wasLightboxOpen = lightbox.classList.contains('open');
        // Não avança o Next Season Map ao fechar: a próxima entrada só
        // muda quando o usuário sair desta lista e voltar para ela.
        lightboxRenderToken++;
        pendingItem = null;
        sequelPosterToggleToken++;
        sequelPosterActive = false;
        sequelPosterDefaultSrc = '';
        sequelPosterAltSrc = '';
        lightboxAnnounce?.classList.remove('is-sequel-toggle', 'is-sequel-active');
        lightboxAnnounce?.removeAttribute('aria-pressed');
        if (currentItem && REZERO_IDS.includes(currentItem.id)) {
          fadeOutAudio(rezeroSound);
        }
        if (currentItem && JJK_IDS.includes(currentItem.id)) {
          fadeOutAudio(jjkSound);
        }
        if (currentItem && AOT_IDS.includes(currentItem.id)) {
          fadeOutAudio(aotSound);
        }
        if (currentItem && ONE_PIECE_IDS.includes(currentItem.id)) {
          fadeOutAudio(onePieceSound);
        }
        if (currentItem && CSM_IDS.includes(currentItem.id)) {
          fadeOutAudio(csmSound);
        }
        if (currentItem && CODE_GEASS_IDS.includes(currentItem.id)) {
          fadeOutAudio(codeGeassSound);
        }
        if (currentItem && CYBER_IDS.includes(currentItem.id)) {
          fadeOutAudio(cyberSound);
        }
        if (currentItem && HXH_IDS.includes(currentItem.id)) {
          fadeOutAudio(hxhSound);
        }
        if (currentItem && OSHI_NO_KO_IDS.includes(currentItem.id)) {
          fadeOutAudio(oshiNoKoSound);
        }
        if (currentItem && MUSHOKU_TENSEI_IDS.includes(currentItem.id)) {
          fadeOutAudio(mushokuTenseiSound);
        }
        resetPosterSoundRate();
        stopTitleMarquee();
        document.title = DEFAULT_PAGE_TITLE;
        closeImageZoom();
        // Reseta a seta do "watch now" pra próxima vez que o lightbox for
        // aberto começar sempre fechada (o estado só deve "sobreviver"
        // enquanto o usuário navega de pôster em pôster dentro da MESMA
        // sessão do lightbox).
        watchNowExtraOpen = false;
        randomPlanNavigation = false;
        randomPlanNavigationLocked = false;
        randomPlanHistory = [];
        randomPlanHistoryIndex = -1;
        lightbox.classList.remove('mobile-pull-dragging', 'mobile-pull-rebounding', 'mobile-pull-closing', 'mobile-pull-closing-active');
        lightbox.style.removeProperty('--lb-pull-y');
        lightbox.style.removeProperty('--lb-pull-opacity');
        lightbox.classList.remove('open');
        lightbox.setAttribute('aria-hidden', 'true');
        lightboxScrollIndicator?.classList.remove('visible', 'at-bottom');
        hideJpNameBtn();
        newPosterAssetToken++;
        newPosterAssetPaths = null;
        // Fecha o layout ativo sem apagar a preferência salva do usuário.
        setNewPosterStyleActive(false, true);
        newPosterStyleBtn.classList.remove('visible');
        newPosterStyleBtn.setAttribute('aria-hidden', 'true');
        newPosterStyleBtn.tabIndex = -1;
        if (randomizerLightboxBtn) {
          randomizerLightboxBtn.classList.remove('visible');
          randomizerLightboxBtn.setAttribute('aria-hidden', 'true');
          randomizerLightboxBtn.tabIndex = -1;
        }
        if (soundBtn) {
          resetPosterSoundDrag();
          soundBtn.classList.remove('visible');
          soundBtn.setAttribute('aria-hidden', 'true');
          soundBtn.tabIndex = -1;
        }
        unlockBodyScroll(skipScrollRestore);
        setTimeout(() => {
          lightboxImg.src = '';
          if (lightboxTitle) lightboxTitle.textContent = '';
          if (lightboxInfo) lightboxInfo.textContent = '';
          lightbox.classList.remove('simple-mode');
          if (calendarBtn) {
            calendarBtn.classList.remove('visible');
            calendarBtn.dataset.animeId = '';
            calendarBtn.setAttribute('aria-hidden', 'true');
            calendarBtn.tabIndex = -1;
          }
          if (lightboxAmbient) lightboxAmbient.classList.remove('ready');
          if (lightboxAmbientImg) lightboxAmbientImg.src = '';
          bannerRenderToken++;
          if (lightboxBanner && lightboxBannerImg) hideLightboxBanner();
          currentItem = null;
        }, 150);
        if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
      }

      // Fase de captura: intercepta o clique antes que ele chegue ao
      // listener do card (que abre link externo / troca de categoria).
      //
      // No "All Animes" (myranks, mode 'all') o card inteiro deve abrir o
      // poster lightbox — esses cards não têm nem data-anime-planet-url
      // (não são linkáveis) nem data-nav-all (não navegam pra outra aba),
      // então dá pra identificá-los só por essa ausência. Nas outras abas
      // o comportamento continua igual: só o poster-wrap (a imagem) abre.
      document.addEventListener('click', function(e) {
        if (e.target.closest('.watch-progress-inc') || e.target.closest('.watch-progress-dec')) return;

        const item = e.target.closest('.anime-item');
        if (!item) return;

        // Card "placeholder" do Announced Sequels (temporada futura ainda
        // sem todos os animes confirmados) — não representa um anime de
        // verdade, então não abre poster lightbox nem faz nada no clique.
        if (item.classList.contains('anime-item--placeholder')) return;

        // O calendário reaproveita o visual dos cards do Watching Now,
        // mas não usa poster lightbox. O clique serve apenas para abrir
        // aquele anime dentro da lista Watching Now.
        if (item.closest('#releaseCalendarView')) return;

        // True Characters usa o mesmo card do All Animes, mas ainda sem
        // poster lightbox (a lista não tem os dados/metadados que o
        // lightbox espera) — clique nesses cards não faz nada por enquanto.
        if (currentCategory === 'trueCharacters') return;

        // Cada card de Seasons & Movies mantém sua arte/título próprios,
        // mas abre o poster-lightbox da obra-mãe e salta para a linha MAL
        // cadastrada em seasonRanksData (sourceAnime + sourceEntry).
        if (currentCategory === 'seasonRanks') {
          const proxy = getSeasonRankLightboxCard(item);
          if (!proxy) return;
          const selection = window.getSelection();
          if (selection && selection.toString().length > 0 && item.contains(selection.anchorNode)) return;
          e.preventDefault();
          e.stopPropagation();
          openLightbox(proxy);
          return;
        }

        const isAllAnimesCard = !item.hasAttribute('data-anime-planet-url') && !item.hasAttribute('data-nav-all');
        const isPlanToWatchCard = item.hasAttribute('data-plan-to-watch');
        // Cards de "Unwatched or in Progress" (dentro de Announced
        // Sequels) usam o mesmo painel completo do Watching Now/Plan to
        // Watch — clicar em qualquer parte do card deve abrir o poster
        // lightbox, igual aos outros dois.
        const isRichPanelCard = item.hasAttribute('data-rich-panel');

        const trigger = (isAllAnimesCard || isPlanToWatchCard || isRichPanelCard) ? item : e.target.closest('.poster-wrap');
        if (!trigger || !item.contains(trigger)) return;

        // Se o usuário estava selecionando texto do card (pra copiar o
        // título, por exemplo), não abre o lightbox — só abre em um
        // clique "seco", sem seleção ativa.
        const selection = window.getSelection();
        if (selection && selection.toString().length > 0 && item.contains(selection.anchorNode)) return;

        e.preventDefault();
        e.stopPropagation();

        openLightbox(item);
      }, true);

      if (soundBtn) {
        soundBtn.addEventListener('click', function(e) {
          e.preventDefault();
          e.stopPropagation();
          if (soundDragSuppressClick) { soundDragSuppressClick = false; return; }
          togglePosterSound();
        });
      }

      if (calendarBtn) {
        calendarBtn.addEventListener('click', function(e) {
          e.preventDefault();
          e.stopPropagation();

          const animeId = calendarBtn.dataset.animeId || '';
          if (!animeId) return;

          closeLightbox(true);

          // O calendário já expõe sua função de abertura globalmente.
          // Mantém o scroll durante a troca e, depois do render, leva
          // diretamente ao card correspondente dentro do dia correto.
          if (typeof window.__setReleaseCalendarMode === 'function') {
            window.__setReleaseCalendarMode(true, { keepScroll: true });
          }

          // No mobile, a retirada do position:fixed do lightbox e a
          // montagem do calendário podem terminar em frames diferentes.
          // Procura o card novamente pelo ID e usa o salto estabilizado;
          // no desktop preserva exatamente o comportamento anterior.
          const jumpToCalendarCard = (attemptsLeft) => {
            const target = document.getElementById(`calendar-${animeId}`);
            if (!target) {
              if (attemptsLeft > 0) setTimeout(() => jumpToCalendarCard(attemptsLeft - 1), 70);
              return;
            }

            scrollToElement(target);
          };

          requestAnimationFrame(() => requestAnimationFrame(() => jumpToCalendarCard(8)));
        });
      }

      if (randomPlanBtn) {
        randomPlanBtn.addEventListener('click', function(e) {
          e.preventDefault();
          e.stopPropagation();
          const randomItem = pickRandomPlanItem();
          if (!randomItem) return;
          if (lightbox.classList.contains('open')) {
            randomPlanNavigation = true;
            randomPlanNavigationLocked = true;
            randomPlanHistory = [randomItem];
            randomPlanHistoryIndex = 0;
            swapItem(randomItem);
          } else {
            randomPlanHistory = [randomItem];
            randomPlanHistoryIndex = 0;
            openLightbox(randomItem, { randomPlan: true });
          }
        });
      }

      if (randomizerLightboxBtn) {
        randomizerLightboxBtn.addEventListener('click', function(e) {
          e.preventDefault();
          e.stopPropagation();
          if (!lightbox.classList.contains('open') || !randomPlanNavigationLocked) return;
          const randomItem = pickRandomPlanItem(currentItem);
          if (!randomItem) return;
          randomPlanNavigation = true;
          randomPlanNavigationLocked = true;
          swapItem(randomItem);
        });
      }

      // Fecha o posterlightbox e abre o drawer na busca. Com "query", a busca já
      // abre pesquisando esse nome; vazio, abre a busca limpa. Em ambos os casos
      // guarda o anime de origem pra voltar pra ele quando o drawer fechar.
      function openSearchFromLightbox(query) {
        // Guarda de onde o usuário veio ANTES de fechar o lightbox
        // (closeLightbox zera currentItem e as flags do randomizer).
        window.__posterReturnAfterSearch = {
          item: currentItem,
          scrollY: __scrollLockY,
          randomPlan: randomPlanNavigationLocked
        };

        closeLightbox(true);
        openDrawer('search', { focus: false });

        const searchInput = document.getElementById('searchDrawerInput');
        const searchBox = document.getElementById('searchBoxDrawer');
        if (!searchInput) return;
        searchInput.value = query || '';
        if (searchBox) searchBox.classList.toggle('has-value', !!query);
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        requestAnimationFrame(() => searchInput.focus());
      }

      // Abre no próprio lightbox o anime citado em prequel/sequel. O card é
      // montado a partir dos dados (igual ao randomizer do Plan to Watch), então
      // funciona mesmo que o anime esteja em outra lista/categoria.
      const relatedCardCache = new Map();
      function findRelatedEntry(title) {
        const norm = s => String(s || '').trim().toLowerCase();
        const wanted = norm(title);
        if (!wanted) return null;
        const sources = [
          [animeData, 'all'],
          [watchingData, 'watching'],
          [planToWatchData, 'plan'],
          [upcomingAnimeData, 'upcoming']
        ];
        for (const [list, mode] of sources) {
          if (!Array.isArray(list)) continue;
          const index = list.findIndex(a => a && norm(a.title) === wanted);
          if (index !== -1) return { anime: list[index], mode, index };
        }
        return null;
      }
      function openRelatedInLightbox(title) {
        {
          const entry = findRelatedEntry(title);
          if (!entry) return;
          const { anime, mode, index } = entry;
          const cacheKey = mode + ':' + anime.id;
          let card = relatedCardCache.get(cacheKey);
          if (!card) {
            const template = document.createElement('template');
            template.innerHTML = createAnimeCard(anime, mode, null, mode === 'all' ? index : null).trim();
            card = template.content.firstElementChild;
            if (!card) return;
            card.dataset.lightboxRank = String(index + 1);
            card.dataset.lightboxCategory = mode;
            relatedCardCache.set(cacheKey, card);
          }
          swapItem(card);
        }
      }

      if (lightboxInfo) {
        lightboxInfo.addEventListener('click', function(e) {
          const link = e.target.closest('.info-related-link');
          if (!link) return;
          e.preventDefault();
          e.stopPropagation();
          openRelatedInLightbox(link.getAttribute('data-related-title') || '');
        });
      }

      if (searchBtn) {
        searchBtn.addEventListener('click', function(e) {
          e.preventDefault();
          e.stopPropagation();

          const titleEl = currentItem && currentItem.querySelector('.title-anime');
          let query = (titleEl ? titleEl.textContent : lightboxImg.alt || '').trim();
          // Modo japonês ligado (botão あ/EN) neste anime? Então a pesquisa
          // já abre com o nome em japonês (1º malName), em vez do título normal.
          // Lido ANTES do closeLightbox, que zera o jpState.
          if (currentItem && jpState.active && jpState.jpName && jpState.id === currentItem.id) {
            query = jpState.jpName.trim();
          }
          if (!query) return;
          openSearchFromLightbox(query);
        });
      }

      // Chamado pelo closeDrawer() quando o usuário sai da busca sem
      // escolher nada: reabre o posterlightbox do anime de origem.
      window.__reopenPosterAfterSearch = function(ret) {
        if (!ret || !ret.item) return;
        window.scrollTo(0, ret.scrollY || 0);
        openLightbox(ret.item, { randomPlan: !!ret.randomPlan });
      };

      closeBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        closeLightbox();
      });

      lightbox.addEventListener('click', function(e) {
        if (e.target === lightbox) closeLightbox();
      });

      if (lightboxList) {
        const HOVER_RANKING_MODES = new Set(['all', 'romance', 'isekai', 'sports', 'mecha']);
        const HOVER_PREVIEW_TAG_SELECTOR = '.list-tag[data-mode="watching"], .list-tag[data-mode="announced"], '
          + ['all', 'romance', 'isekai', 'sports', 'mecha'].map(m => `.list-tag[data-mode="${m}"]`).join(', ');
        function getCategoryTagPosterSrc(mode, tag = null) {
          if (!currentItem) return '';
          const cardImg = currentItem.querySelector('.poster-wrap img.thumb');
          const titleEl = currentItem.querySelector('.title-anime');
          const itemTitle = titleEl ? titleEl.textContent.trim() : (cardImg?.alt || '');

          if (mode === 'watching') {
            // A entrada de Watching Now possui seu próprio pôster vertical.
            // Usa ID primeiro e título normalizado como fallback para entradas
            // equivalentes que foram cadastradas com IDs diferentes.
            const watchEntry = watchingData.find(a => a.id === currentItem.id)
              || watchingData.find(a => normalizeAnimeLookupTitle(a.title) === normalizeAnimeLookupTitle(itemTitle));
            return watchEntry?.img || '';
          }

          if (mode === 'announced') {
            // Announced Sequels usa a arte da pasta -sequels, a mesma mostrada
            // pelo card dessa categoria; respeita também entradas extras (#2...).
            // Importante: usa a mesma fonte canônica de showItem() (animeData
            // primeiro) em vez do <img> do card atual, porque quando o
            // lightbox é aberto a partir de Watching Now/Plan to Watch o card
            // usa um caminho de pasta diferente (assets/images/watchingnow-images/...),
            // que sequelsThumbSrc mapearia para uma pasta -sequels sem a
            // imagem, fazendo o preload falhar e o pôster nunca trocar.
            const sequelAnimeSource = animeData.find(a => a.id === currentItem.id)
              || watchingData.find(a => a.id === currentItem.id)
              || planToWatchData.find(a => a.id === currentItem.id)
              || upcomingAnimeData.find(a => a.id === currentItem.id);
            const originalSrc = (sequelAnimeSource && sequelAnimeSource.img)
              || (cardImg && (cardImg.getAttribute('data-poster-src')
                || cardImg.getAttribute('data-src') || cardImg.currentSrc || cardImg.src));
            const keys = getAnnouncedKeys(currentItem.id);
            const nsKey = getPreferredAnnouncedKey(
              currentItem.id,
              keys,
              (tag && tag.getAttribute('data-ns-key')) || currentItem.getAttribute('data-ns-key') || ''
            );
            return originalSrc && nsKey ? sequelsThumbSrc(originalSrc, nsKey) : '';
          }

          // Tags de ranking (All Animes, Romance, Isekai...): mostram o pôster
          // da lista All Animes, útil quando o lightbox foi aberto por
          // Watching Now / Announced Sequels e o pôster atual é outro.
          if (HOVER_RANKING_MODES.has(mode)) {
            const allEntry = animeData.find(a => a.id === currentItem.id)
              || animeData.find(a => normalizeAnimeLookupTitle(a.title) === normalizeAnimeLookupTitle(itemTitle));
            return allEntry?.img || '';
          }

          return '';
        }

        function previewCategoryTagPoster(tag) {
          const mode = tag?.getAttribute('data-mode');
          if (mode !== 'watching' && mode !== 'announced' && !HOVER_RANKING_MODES.has(mode)) return;
          const item = currentItem;
          const src = getCategoryTagPosterSrc(mode, tag);
          if (!item || !lightbox.classList.contains('open')) return;
          // Sem pôster próprio ou igual ao que já está na tela: garante que
          // uma prévia anterior (ex.: Announced Sequels) seja desfeita.
          const shownSrc = (sequelPosterActive && sequelPosterAltSrc) ? sequelPosterAltSrc : sequelPosterDefaultSrc;
          if (!src || src === shownSrc) {
            restorePosterAfterCategoryTagPreview();
            return;
          }

          categoryTagPreviewActive = true;
          categoryTagPreviewMode = mode;
          const token = ++categoryTagPreviewToken;
          preloadLightboxPoster(src, 'high').then(loaded => {
            if (!loaded || token !== categoryTagPreviewToken || !categoryTagPreviewActive
              || currentItem !== item || !lightbox.classList.contains('open')) return;
            lightboxImg.src = src;
            updateAmbientFromPoster(src);
          });
        }

        previewCategoryTagPosterFromRenderer = previewCategoryTagPoster;

        function restorePosterAfterCategoryTagPreview() {
          if (!categoryTagPreviewActive) {
            categoryTagPreviewMode = '';
            return;
          }
          categoryTagPreviewActive = false;
          categoryTagPreviewMode = '';
          categoryTagPreviewToken++;
          if (!currentItem || !lightbox.classList.contains('open')) return;
          const src = (sequelPosterActive && sequelPosterAltSrc)
            ? sequelPosterAltSrc
            : sequelPosterDefaultSrc;
          if (!src) return;
          lightboxImg.src = src;
          updateAmbientFromPoster(src);
        }

        // No desktop, passar o mouse sobre Watching Now ou Announced Sequels
        // pré-visualiza o pôster usado naquela categoria. A navegação por clique
        // continua intacta; eventos de toque não simulam hover no mobile.
        lightboxList.addEventListener('pointerover', function(e) {
          if (e.pointerType === 'touch') return;
          const tag = e.target.closest(HOVER_PREVIEW_TAG_SELECTOR);
          if (!tag || !lightboxList.contains(tag) || (e.relatedTarget && tag.contains(e.relatedTarget))) return;
          previewCategoryTagPoster(tag);
        });
        lightboxList.addEventListener('pointerout', function(e) {
          if (e.pointerType === 'touch') return;
          const tag = e.target.closest(HOVER_PREVIEW_TAG_SELECTOR);
          if (!tag || !lightboxList.contains(tag) || (e.relatedTarget && tag.contains(e.relatedTarget))) return;
          // Indo direto para outra tag com prévia, o pointerover dela decide
          // (mostra o novo pôster ou restaura), sem piscar.
          const nextTag = e.relatedTarget && e.relatedTarget.closest
            ? e.relatedTarget.closest(HOVER_PREVIEW_TAG_SELECTOR)
            : null;
          if (nextTag && lightboxList.contains(nextTag)) return;
          restorePosterAfterCategoryTagPreview();
        });
        // Saiu da área das tags (ou foi para outra tag sem prévia): volta ao pôster.
        lightboxList.addEventListener('pointerleave', function(e) {
          if (e.pointerType === 'touch') return;
          restorePosterAfterCategoryTagPreview();
        });

        lightboxList.addEventListener('click', function(e) {
          const btn = e.target.closest('.list-tag');
          if (!btn) return;
          e.preventDefault();
          e.stopPropagation();
          const targetId = btn.getAttribute('data-target-id');
          const targetMode = btn.getAttribute('data-mode');
          closeLightbox(true);
          if (targetMode === 'favEpisodes') {
            navigateToFavoriteEpisodeById(targetId);
            return;
          }
          if (typeof navigateToAnimeInCategory === 'function') {
            navigateToAnimeInCategory(targetId, targetMode);
          }
        });
      }

      // ── Carrossel True Characters: arrastar com o mouse (PC). No touch o
      // scroll nativo já funciona. Clique logo após um arrasto é ignorado. ──
      if (lightboxCharacters) {
        let dragEl = null, startX = 0, startLeft = 0, moved = false;
        lightboxCharacters.addEventListener('pointerdown', function(e) {
          if (e.pointerType !== 'mouse' || e.button !== 0) return;
          const grid = e.target.closest('.poster-lightbox-characters-grid');
          if (!grid || grid.scrollWidth <= grid.clientWidth) return;
          dragEl = grid; startX = e.clientX; startLeft = grid.scrollLeft; moved = false;
        });
        window.addEventListener('pointermove', function(e) {
          if (!dragEl) return;
          const dx = e.clientX - startX;
          if (!moved && Math.abs(dx) > 5) { moved = true; dragEl.classList.add('is-dragging'); }
          if (moved) dragEl.scrollLeft = startLeft - dx;
        });
        const endDrag = function() {
          if (!dragEl) return;
          dragEl.classList.remove('is-dragging');
          dragEl = null;
          if (moved) setTimeout(function() { moved = false; }, 0);
        };
        window.addEventListener('pointerup', endDrag);
        window.addEventListener('pointercancel', endDrag);
        // Remove o fade da direita quando a rolagem chega ao fim.
        lightboxCharacters.addEventListener('scroll', function(e) {
          const g = e.target;
          if (!g || !g.classList || !g.classList.contains('poster-lightbox-characters-grid')) return;
          g.classList.toggle('at-end', g.scrollLeft + g.clientWidth >= g.scrollWidth - 2);
        }, true);
        lightboxCharacters.addEventListener('click', function(e) {
          if (moved) { e.preventDefault(); e.stopPropagation(); }
        }, true);
      }

      if (lightboxCharacters) {

        lightboxCharacters.addEventListener('click', function(e) {
          if (e.target.closest('.poster-lightbox-characters-label')) {
            e.preventDefault();
            e.stopPropagation();
            closeLightbox(true);
            currentCategory = 'trueCharacters';
            render();
            window.scrollTo({ top: 0, behavior: 'instant' });
            return;
          }
          const link = e.target.closest('.poster-lightbox-character-link');
          if (!link) return;
          e.preventDefault();
          e.stopPropagation();
          closeLightbox(true);
          navigateToAnimeInCategory(link.dataset.characterId, 'trueCharacters');
        });
      }

      // ── Botão "MyAnimeList" dentro do lightbox: no mobile ele é só um
      // selo visual (sem navegar pra lugar nenhum); no desktop continua
      // funcionando normalmente como link pro MyAnimeList. Esse mesmo
      // handler cuida das DUAS cópias do bloco Anime-Planet/Crunchyroll/
      // MyAnimeList — a de dentro do painel (mobile) e a de baixo da
      // imagem (desktop) — ver "lightboxMal"/"lightboxMediaWatchNow". ──
      // Abre/fecha o ".watch-now-extra" (Crunchyroll/MyAnimeList) de um
      // container ".watch-now-links" — mesma lógica usada tanto pela seta
      // quanto pelo clique no texto "MORE INFO" (ver handleWatchNowAreaClick).
      function openWatchNowExtra(container, toggleBtn) {
        if (!container) return;
        const isOpen = container.classList.toggle('open');
        container.querySelectorAll('.watch-now-toggle').forEach(function(btn) {
          btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        });
        // Lembra o estado pra sobreviver ao próximo render (troca de
        // pôster no lightbox) — ver declaração no topo de
        // renderMalScores.
        watchNowExtraOpen = isOpen;
        // Trava a rolagem do painel durante a animação de largura
        // pra barra de rolagem não "piscar" no meio do caminho, e
        // destrava quando ela termina.
        const panel = container.closest('.poster-lightbox-panel');
        if (panel) {
          panel.classList.add('watch-now-animating');
          window.clearTimeout(panel._watchNowAnimTimeout);
          panel._watchNowAnimTimeout = window.setTimeout(function() {
            panel.classList.remove('watch-now-animating');
          }, 380);
        }
        // Sem auto-scroll ao abrir: como tudo fica numa linha só e o
        // container começa com scrollLeft 0, as duas setas (esquerda e
        // direita) ficam visíveis de cara. Se ainda assim não couber
        // tudo numa tela bem estreita, dá pra arrastar na horizontal
        // manualmente (ver CSS ".watch-now-links" overflow-x:auto).
        window.cancelAnimationFrame(container._watchNowScrollRaf);
        if (!isOpen) {
          container.scrollTo({ left: 0, behavior: 'smooth' });
        }
      }

      // Abre/fecha a linha com o nome real da temporada no MyAnimeList
      // (ver "malName" nos dados e ".rank-mal-season--toggleable" no
      // CSS) — a linha extra é sempre o PRÓXIMO elemento irmão da linha
      // clicada, já que são geradas juntas, uma logo após a outra (ver
      // "realnameRowHtml" em renderMalScores).
      function toggleMalRealnameRow(toggleEl) {
        const row = toggleEl.closest('.rank-mal-row');
        const nameRow = row && row.nextElementSibling;
        if (!nameRow || !nameRow.classList.contains('rank-mal-realname-row')) return;
        const isOpen = nameRow.classList.toggle('open');
        toggleEl.classList.toggle('open', isOpen);
        toggleEl.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      }

      // Setinha ao lado do logo do MyAnimeList: abre/fecha de uma vez só
      // TODAS as linhas de nome real das temporadas dentro do mesmo
      // ".rank-mal" — útil pra não precisar clicar temporada por
      // temporada quando há várias. O estado (aberto/fechado) do botão
      // decide a ação: se está fechado, abre tudo; se está aberto,
      // fecha tudo — mesmo que alguma temporada tenha sido aberta/
      // fechada individualmente nesse meio tempo.
      function toggleAllMalRealnameRows(btn) {
        const container = btn.closest('.rank-mal');
        if (!container) return;
        const isOpen = !btn.classList.contains('open');
        btn.classList.toggle('open', isOpen);
        btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        container.querySelectorAll('.rank-mal-season--toggleable').forEach(toggleEl => {
          const row = toggleEl.closest('.rank-mal-row');
          const nameRow = row && row.nextElementSibling;
          if (!nameRow || !nameRow.classList.contains('rank-mal-realname-row')) return;
          nameRow.classList.toggle('open', isOpen);
          toggleEl.classList.toggle('open', isOpen);
          toggleEl.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        });
      }

      function handleWatchNowAreaClick(e) {
        // No mobile, o logo acima das notas é apenas identificação
        // visual do MyAnimeList e nunca abre um site externo.
        const myRanksMalLogo = e.target.closest('a.rank-mal-myranks-logo');
        if (myRanksMalLogo && window.matchMedia('(max-width: 760px)').matches) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        // Setinha ao lado do logo do MyAnimeList: abre/fecha todas as
        // linhas de nome real de uma vez (ver "toggleAllMalRealnameRows").
        const toggleAllBtn = e.target.closest('.rank-mal-toggle-all');
        if (toggleAllBtn) {
          e.preventDefault();
          e.stopPropagation();
          toggleAllMalRealnameRows(toggleAllBtn);
          return;
        }
        // Setinha ao lado do nome da temporada (ex: "1ª temporada"):
        // revela/esconde o nome real dessa temporada no MyAnimeList,
        // numa linha logo abaixo — ver "malName" nos dados.
        const nameToggle = e.target.closest('.rank-mal-season--toggleable');
        if (nameToggle) {
          e.preventDefault();
          e.stopPropagation();
          toggleMalRealnameRow(nameToggle);
          return;
        }
        // Seta: revela/esconde Crunchyroll e MyAnimeList ao lado do
        // Anime-Planet, e ela mesma "anda" até ficar do lado do
        // MyAnimeList (ver CSS ".watch-now-toggle"/".watch-now-extra").
        const toggleBtn = e.target.closest('.watch-now-toggle');
        if (toggleBtn) {
          e.preventDefault();
          e.stopPropagation();
          openWatchNowExtra(toggleBtn.closest('.watch-now-links'), toggleBtn);
          return;
        }
        // "RESOURCES ABOUT": enquanto a seta está fechada, clicar no
        // texto sempre abre ela (nunca navega direto pro Anime-Planet,
        // mesmo quando não há Crunchyroll/MyAnimeList escondido pra
        // revelar — ver CSS ".watch-now-links:not(.open) .rank-mal-
        // label--anime-planet .anime-planet-btn-logo"/"svg", que
        // escondem o logo e o ícone de link externo enquanto fechada,
        // deixando só o texto visível). Só depois de aberta, com o
        // logo do Anime-Planet visível, é que clicar nele navega de
        // fato — isso já acontece sozinho: o "moreInfoText" não bate
        // mais (container já está "open"), então o clique cai no
        // comportamento padrão do link <a>.
        const moreInfoText = e.target.closest('.watch-now-more-info-text');
        if (moreInfoText) {
          const container = moreInfoText.closest('.watch-now-links');
          if (container && !container.classList.contains('open')) {
            e.preventDefault();
            e.stopPropagation();
            openWatchNowExtra(container, null);
            return;
          }
        }
        const btn = e.target.closest('a.rank-mal-label:not(.rank-mal-label--anime-planet):not(.rank-mal-label--crunchyroll):not(.rank-mal-label--netflix):not(.rank-mal-label--mal)');
        if (!btn) return;
        if (window.matchMedia('(max-width: 760px)').matches) {
          e.preventDefault();
        }
      }


      // Passar o mouse em cima de QUALQUER uma das duas setas (esquerda ou
      // direita) acende o hover nas duas ao mesmo tempo: em vez de estilizar
      // só o botão sob o cursor, marca o container ".watch-now-links" com
      // uma classe ("toggle-hover") e o CSS cuida de aplicar a cor de hover
      // nos dois botões ".watch-now-toggle" dentro dele (ver CSS).
      function handleWatchNowAreaMouseOver(e) {
        const toggleBtn = e.target.closest('.watch-now-toggle, .watch-now-more-info-text');
        if (!toggleBtn) return;
        const container = toggleBtn.closest('.watch-now-links');
        if (container) container.classList.add('toggle-hover');
      }

      function handleWatchNowAreaMouseOut(e) {
        const toggleBtn = e.target.closest('.watch-now-toggle, .watch-now-more-info-text');
        if (!toggleBtn) return;
        // Ignora quando o mouse só se moveu para dentro do próprio botão
        // (ex: do padding pro svg interno), pra não "piscar" o hover.
        if (toggleBtn.contains(e.relatedTarget)) return;
        const container = toggleBtn.closest('.watch-now-links');
        if (container) container.classList.remove('toggle-hover');
      }

      // Enter/Espaço na setinha (role="button", tabindex="0") também
      // abre/fecha o nome real da temporada, igual ao clique.
      function handleMalRealnameKeydown(e) {
        if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
        const nameToggle = e.target.closest('.rank-mal-season--toggleable');
        if (!nameToggle) return;
        e.preventDefault();
        toggleMalRealnameRow(nameToggle);
      }

      if (lightboxMal) {
        lightboxMal.addEventListener('click', handleWatchNowAreaClick);
        lightboxMal.addEventListener('keydown', handleMalRealnameKeydown);
        lightboxMal.addEventListener('mouseover', handleWatchNowAreaMouseOver);
        lightboxMal.addEventListener('mouseout', handleWatchNowAreaMouseOut);
      }
      if (lightboxMoreInfo) {
        lightboxMoreInfo.addEventListener('click', handleWatchNowAreaClick);
        lightboxMoreInfo.addEventListener('mouseover', handleWatchNowAreaMouseOver);
        lightboxMoreInfo.addEventListener('mouseout', handleWatchNowAreaMouseOut);
      }
      if (lightboxMediaWatchNow) {
        lightboxMediaWatchNow.addEventListener('click', handleWatchNowAreaClick);
        lightboxMediaWatchNow.addEventListener('mouseover', handleWatchNowAreaMouseOver);
        lightboxMediaWatchNow.addEventListener('mouseout', handleWatchNowAreaMouseOut);
      }

      // M ou Espaço: toque = play/pause do SFX, segurar = 2x.
      function isSfxHoldKey(e) {
        return e.key === 'm' || e.key === 'M' || e.key === ' ' || e.code === 'Space';
      }
      function isTypingTarget(e) {
        const t = e.target;
        return !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));
      }

      document.addEventListener('keydown', function(e) {
        if (!lightbox.classList.contains('open')) return;

        // Ctrl+F: abre a busca do drawer (sem nome de anime). Ao fechar o drawer,
        // volta pro posterlightbox do anime em que estava.
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'f' || e.key === 'F' || e.code === 'KeyF')) {
          e.preventDefault();
          e.stopPropagation();
          if (currentItem && !(lightboxZoom && lightboxZoom.classList.contains('open'))) openSearchFromLightbox('');
          return;
        }

        if (isSfxHoldKey(e) && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e) && soundBtn && soundBtn.classList.contains('visible')) {
          e.preventDefault();
          e.stopPropagation();
          // Auto-repeat do teclado: ignora, quem manda é o timer do 1º toque.
          if (e.repeat || sfxMDown) return;
          sfxMDown = true;
          sfxHoldTimer = setTimeout(() => {
            sfxHoldTimer = 0;
            if (!sfxMDown) return;
            sfxFast = true;
            applyPosterSoundRate();
          }, SFX_HOLD_MS);
        } else if (e.key === 'Escape') {
          if (lightboxZoom && lightboxZoom.classList.contains('open')) {
            closeImageZoom();
          } else {
            closeLightbox();
          }
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          if (!randomPlanNavigationLocked) navigate(1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          if (!randomPlanNavigationLocked) navigate(-1);
        }
      }, true);

      document.addEventListener('keyup', function(e) {
        if (!isSfxHoldKey(e)) return;
        const sfxVisible = soundBtn && soundBtn.classList.contains('visible');
        if (sfxMDown && sfxVisible && lightbox.classList.contains('open')) e.preventDefault();
        if (!sfxMDown) return;
        const wasHold = sfxFast;
        resetPosterSoundRate();
        // Toque curto (não chegou a virar 2x) = play/pause.
        if (!wasHold && lightbox.classList.contains('open') && sfxVisible) {
          togglePosterSound();
        }
      }, true);
      window.addEventListener('blur', resetPosterSoundRate);

      // ── Swipe dentro do lightbox (mobile) — troca de card, igual às setas ──
      // Usa fase de captura + stopPropagation pra impedir que o swipe
      // "vaze" pro listener global e mude a lista/categoria do fundo.
      let lbTouchStartX = 0;
      let lbTouchStartY = 0;
      let lbTouchStartTime = 0;
      let lbSwiping = false;
      let lbPullToClose = false;
      let lbPullActive = false;
      let lbPullOffset = 0;
      let lbPullCloseTimer = 0;
      let lbPullLastY = 0;
      let lbPullLastTime = 0;
      let lbPullVelocity = 0;

      const LB_SWIPE_MIN_DISTANCE = 40;
      const LB_SWIPE_MAX_OFF_AXIS = 60;
      const LB_SWIPE_MAX_TIME = 600;
      const LB_PULL_TO_CLOSE_DISTANCE = 64;
      const LB_PULL_MAX = 150;          // deslocamento máximo (rubber-band)
      const LB_PULL_RESISTANCE = 190;   // quanto maior, mais "solto" no início
      const LB_PULL_FLING_VELOCITY = 0.6; // px/ms — solta rápido fecha mesmo sem puxar muito

      function applyMobilePullVars(offset) {
        const progress = Math.min(offset / LB_PULL_MAX, 1);
        lightbox.style.setProperty('--lb-pull-y', `${offset}px`);
        lightbox.style.setProperty('--lb-pull-opacity', String(Math.max(0.55, 1 - progress * 0.45)));
        lightbox.style.setProperty('--lb-pull-scale', String(1 - progress * 0.09));
        lightbox.style.setProperty('--lb-pull-radius', `${progress * 28}px`);
      }

      function resetMobilePull() {
        if (!lightbox) return;
        lightbox.classList.remove('mobile-pull-dragging', 'mobile-pull-closing', 'mobile-pull-closing-active');
        lightbox.classList.add('mobile-pull-rebounding');
        lightbox.style.removeProperty('--lb-pull-y');
        lightbox.style.removeProperty('--lb-pull-opacity');
        lightbox.style.removeProperty('--lb-pull-scale');
        lightbox.style.removeProperty('--lb-pull-radius');
        window.setTimeout(() => {
          lightbox.classList.remove('mobile-pull-rebounding');
          schedulePositionJpNameBtn();
        }, 280);
        lbPullActive = false;
        lbPullOffset = 0;
      }

      function closeFromMobilePull() {
        if (lbPullCloseTimer || !lightbox.classList.contains('open')) return;
        lbPullToClose = true;
        lbSwiping = false;
        lbPullActive = false;
        lightbox.classList.remove('mobile-pull-dragging', 'mobile-pull-rebounding');
        lightbox.classList.add('mobile-pull-closing');
        requestAnimationFrame(() => lightbox.classList.add('mobile-pull-closing-active'));
        lbPullCloseTimer = window.setTimeout(() => {
          lbPullCloseTimer = 0;
          closeLightbox();
        }, 260);
      }

      lightbox.addEventListener('touchstart', function(e) {
        if (!lightbox.classList.contains('open')) return;
        e.stopPropagation();

        // Arrastar o mini player de SFX não pode iniciar o gesto de puxar para
        // fechar nem a navegação por swipe do posterlightbox.
        if (e.target.closest && e.target.closest('.poster-lightbox-sound')) {
          lbSwiping = false;
          lbPullToClose = false;
          lbPullActive = false;
          lbPullOffset = 0;
          return;
        }

        // No mobile, o bloco de True Characters tem rolagem horizontal
        // própria. O toque iniciado nessa área deve permanecer na faixa
        // de personagens e nunca acionar a navegação do posterlightbox.
        if (
          window.matchMedia('(max-width: 760px)').matches &&
          e.target.closest('.poster-lightbox-characters')
        ) {
          lbSwiping = false;
          lbPullToClose = false;
          lbPullActive = false;
          lbPullOffset = 0;
          return;
        }

        if (e.touches.length !== 1) return;
        lbTouchStartX = e.touches[0].clientX;
        lbTouchStartY = e.touches[0].clientY;
        lbTouchStartTime = Date.now();
        lbPullLastY = e.touches[0].clientY;
        lbPullLastTime = lbTouchStartTime;
        lbPullVelocity = 0;
        lbSwiping = true;
        lbPullToClose = false;
        lbPullActive = false;
        lbPullOffset = 0;
      }, { capture: true, passive: true });

      lightbox.addEventListener('touchmove', function(e) {
        if (!lightbox.classList.contains('open')) return;
        e.stopPropagation();
        if (!window.matchMedia('(max-width: 760px)').matches || !lbSwiping) return;

        const touch = e.touches[0];
        if (!touch) return;
        const dx = touch.clientX - lbTouchStartX;
        const dy = touch.clientY - lbTouchStartY;
        const figureIsAtTop = !lightboxFigure || lightboxFigure.scrollTop <= 1;

        // No topo do posterlightbox, o gesto de puxar para atualizar é
        // convertido em fechar o modal. O preventDefault bloqueia o
        // pull-to-refresh nativo antes de ele alcançar a página.
        if (figureIsAtTop && dy > 0 && dy > Math.abs(dx)) {
          e.preventDefault();
          const now = Date.now();
          const dt = now - lbPullLastTime;
          if (dt > 0) lbPullVelocity = (touch.clientY - lbPullLastY) / dt;
          lbPullLastY = touch.clientY;
          lbPullLastTime = now;

          lbPullActive = true;
          // Resistência tipo "rubber band": acompanha o dedo no começo e
          // vai ficando mais duro, igual ao gesto de fechar do Instagram.
          lbPullOffset = LB_PULL_MAX * (1 - Math.exp(-dy / LB_PULL_RESISTANCE));
          lightbox.classList.remove('mobile-pull-rebounding');
          lightbox.classList.add('mobile-pull-dragging');
          applyMobilePullVars(lbPullOffset);
        }
      }, { capture: true, passive: false });

      lightbox.addEventListener('touchend', function(e) {
        if (!lightbox.classList.contains('open')) return;
        e.stopPropagation();
        if (lbPullActive) {
          const isFling = lbPullVelocity > LB_PULL_FLING_VELOCITY && lbPullOffset > 24;
          if (lbPullOffset >= LB_PULL_TO_CLOSE_DISTANCE || isFling) closeFromMobilePull();
          else resetMobilePull();
          return;
        }
        if (lbPullToClose) {
          lbPullToClose = false;
          return;
        }
        if (!lbSwiping) return;
        lbSwiping = false;

        const touch = e.changedTouches[0];
        const dx = touch.clientX - lbTouchStartX;
        const dy = touch.clientY - lbTouchStartY;
        const dt = Date.now() - lbTouchStartTime;

        if (dt > LB_SWIPE_MAX_TIME) return;
        if (Math.abs(dy) > LB_SWIPE_MAX_OFF_AXIS) return;
        if (Math.abs(dx) < LB_SWIPE_MIN_DISTANCE) return;
        if (randomPlanNavigationLocked) return;

        if (dx < 0) {
          navigate(1);   // swipe pra esquerda = próximo card
        } else {
          navigate(-1);  // swipe pra direita = card anterior
        }
      }, { capture: true, passive: true });
    })();

    function normalizeTilde(infoStr) {
      if (!infoStr) return infoStr;
      return infoStr
        .replace(/\(\s*~{1,3}\s*\)/g, '<span class="pause-icon">ic</span>')
        // "(rw)" vira o "RW" azul (.rewatch-icon), igual o (~) vira o "MW" amarelo (.pause-icon).
        .replace(/\(\s*rw\s*\)/gi, '<span class="rewatch-icon">rw</span>');
    }


    // Notas do MyAnimeList (opcional, só pra itens do "All Animes"):
    // adicione um campo "mal" em qualquer item abaixo, assim:
    //   mal: [
    //     { label: "1ª temporada", episodes: 25, note: 8.42 },
    //     { label: "2ª temporada", episodes: 25, note: 8.91 }
    //   ]
    // Itens sem "mal" simplesmente não mostram essa seção no modal.

    const WATCHING_NO_SEASON_LABEL = { text: "Non-Seasonal Anime", color: "#7dd3fc" };
    const WATCHING_SEASON_ORDER = ["fall-2026", "summer-2026", "spring-2026", "winter-2026", "on-hold",];
    const WATCHING_SEASON_LABELS = {
      "fall-2026": { text: "Fall Season 2026", color: "#ef6a3a", url: "https://myanimelist.net/anime/season/2026/fall" }, // Laranja-avermelhado (outono)
      "summer-2026": { text: "Summer Season 2026", color: "#fbbf24", url: "https://myanimelist.net/anime/season/2026/summer" }, // Âmbar / Laranja Lighter
      "spring-2026": { text: "Spring Season 2026", color: "#f472b6", url: "https://myanimelist.net/anime/season/2026/spring" }, // Rosa Lighter
      "winter-2026": { text: "Winter Season 2026", color: "#FFFAFA", url: "https://myanimelist.net/anime/season/2026/winter" }, // Azul Claro Lighter
      "on-hold": { text: "On Hold", color: "#fb923c" }, // Laranja
    };

    const ANNOUNCED_GROUP_LABELS = {
      watched: { text: "Watched Animes", color: "#34d399", url: "https://www.anime-planet.com/users/ptbr/lists/announced-sequels-watched-animes-1484121" }, // Verde (mesma cor da categoria)
      watching: { text: "Watching Now", color: "#2dd4bf" }, // Verde-azulado (mesma cor da categoria Watching Now)
      planning: { text: "Plan to Watch", color: "#f59e0b" }, // Âmbar (mesma cor da categoria Plan to Watch)
    };
    

    const animeData = rawAnimeData.map(item => ({
      ...item,
      info: normalizeTilde(item.info)
    }));

    const planToWatchData = rawPlanToWatchData
      .map(item => ({
        ...item,
        info: normalizeTilde(item.info)
      }));

    // Upcoming Animes — animes novos (não são continuações) que ainda vão lançar.
    const upcomingAnimeData = (typeof rawUpcomingAnimeData !== 'undefined' && Array.isArray(rawUpcomingAnimeData)
      ? rawUpcomingAnimeData
      : []
    ).map(item => ({
      ...item,
      info: normalizeTilde(item.info)
    }));

    // Posição de cada anime dentro do próprio rank do plan-to-watch,
    // exibida como número menor nos cards.
    const planRankMap = {};
    planToWatchData.forEach((anime, idx) => {
      planRankMap[anime.id] = idx + 1;
    });
    const watchingData = rawWatchingData.map(item => ({
      ...item,
      info: normalizeTilde(item.info)
    }));

    // Lista "True Characters" — mesma estrutura de objeto usada em
    // animeData (id/img/title/info/...), renderizada com o mesmo card do
    // All Animes, mas sem "studio"/"airedSeason" (não fazem sentido pra
    // personagem) e ainda sem poster lightbox.

    // Metadados (Studio / temporada) definidos direto no HTML/JS acima,
    // usados como valor padrão no modal de detalhes de cada anime.
    // Inclui "All Animes" (animeData), "Watching Now" (watchingData) e
    // "Plan to Watch" (planToWatchData) — basta adicionar "studio" e
    // "airedSeason" no objeto do anime dentro de qualquer uma dessas
    // listas que já aparece aqui.
    const ANIME_STATIC_META = {};
    [...animeData, ...watchingData, ...planToWatchData].forEach(a => {
      const meta = {};
      if (a.studio) meta.studio = a.studio;
      if (a.studios) meta.studios = a.studios;
      if (a.airedSeason) meta.season = a.airedSeason;
      if (a.airedSeasons) meta.airedSeasons = a.airedSeasons;
      if (a.rewatch) meta.rewatch = a.rewatch;
      if (a.rewatchs) meta.rewatchs = a.rewatchs;
      if (Object.keys(meta).length) {
        // O mesmo anime pode existir no MyRanks e no Watching Now.
        // Mescla os metadados para que a entrada do Watching Now não
        // apague o "rewatch" já informado no MyRanks/info.js.
        ANIME_STATIC_META[a.id] = {
          ...(ANIME_STATIC_META[a.id] || {}),
          ...meta
        };
      }
    });

    // Mapa id -> título, usado por renderMeta() para checar se um anime do
    // "Watching Now" também tem entrada na lista principal (animeData),
    // comparando por título (os ids costumam divergir entre as duas
    // listas, ex: "demon-slayer" vs "rw-demon-slayer", "re-zero" vs
    // "re-zero-4").
    const ANIME_TITLE_BY_ID = {};
    [...animeData, ...watchingData, ...planToWatchData].forEach(a => {
      ANIME_TITLE_BY_ID[a.id] = a.title;
    });

    const planIds = new Set(planToWatchData.map(a => a.id));

    const globalRankMap = {};
    animeData
      .filter(anime => !planIds.has(anime.id))
      .forEach((anime, idx) => {
        globalRankMap[anime.id] = idx + 1;
      });

    const SUB_RANK_MODES = new Set(['romance', 'isekai', 'sports', 'mecha']);

    const SUB_CATEGORY_SETS = {
      romance: new Set(romanceIds),
      isekai: new Set(isekaiIds),
      sports: new Set(sportsIds),
      mecha: new Set(mechaIds)
    };

    function getSubCategory(animeId) {
      if (SUB_CATEGORY_SETS.romance.has(animeId)) return 'romance';
      if (SUB_CATEGORY_SETS.isekai.has(animeId)) return 'isekai';
      if (SUB_CATEGORY_SETS.sports.has(animeId)) return 'sports';
      if (SUB_CATEGORY_SETS.mecha.has(animeId)) return 'mecha';
      return null;
    }
    
    const container = document.getElementById('rankingContainer');
    const loadMoreContainer = document.querySelector('.load-more-container');
    const pageTitle = document.getElementById('pageTitle');
    const filterBtnText = document.getElementById('filterBtnText');
    const filterBtnEl = document.getElementById('filterBtn');
    const resetBtnEl = document.getElementById('resetBtn');
    const drawer = document.getElementById('categoryDrawer');
    const backdrop = document.getElementById('drawerBackdrop');
    const closeBtn = document.getElementById('drawerCloseBtn');
    const searchTriggerBtnEl = document.getElementById('searchTriggerBtn');
    // ── Listas indisponíveis ("em breve") ──
    // Para reativar uma lista, é só tirar o modo daqui. Enquanto estiver
    // aqui: o item do drawer fica apagado e sem clique (classe/atributo
    // "disabled", que o resto do código já ignora), o hash da URL volta
    // pro All, o comando de busca some e o render() nunca abre a lista.
    const UNAVAILABLE_MODES = new Set(['seasonRanks']);
    UNAVAILABLE_MODES.forEach(mode => {
      document.querySelectorAll('.drawer-item[data-mode="' + mode + '"]').forEach(el => {
        el.classList.add('disabled');
        el.setAttribute('disabled', '');
        el.setAttribute('aria-disabled', 'true');
        el.setAttribute('tabindex', '-1');
      });
    });
    const drawerItems = Array.from(document.querySelectorAll('.drawer-item:not([disabled])'));
    const mobileBottomNavEl = document.getElementById('mobileBottomNav');
    const mobileBottomNavButtons = mobileBottomNavEl
      ? Array.from(mobileBottomNavEl.querySelectorAll('.mobile-nav-btn'))
      : [];

    let currentCategory = 'watching';
    // Alterna info / Next Season (cards que têm os dois) a cada troca de lista.
    const __nsPhaseByCategory = {};

    // ── Filtro por ano (desktop) ──
    // Barra com os anos logo abaixo do header: ao clicar num ano, a lista
    // mostra só os animes que ESTREARAM nele (1º ano do campo airedSeason,
    // ex: "2006-2008" -> 2006). Vale pra quase todas as listas — fora
    // Seasons & Movies, Coming Soon, Peak Episodes e True Characters.
    // Nas listas de ranking (All + sub-listas) a posição (#) continua sendo
    // a do ranking, não renumera. Clicar de novo no ano (ou no "ALL") limpa.
    const YEAR_FILTER_MODES = new Set(['all', 'romance', 'isekai', 'sports', 'mecha', 'incomplete', 'watching', 'plan']);
    const YEAR_RANK_KEEP_MODES = new Set(['all', 'romance', 'isekai', 'sports', 'mecha']);
    let __selectedYear = null;
    // Coming Soon (announced) usa um seletor de PERÍODO em vez de ano:
    // Winter 2027, Spring 2027, Coming soon, TBA... (desktop e mobile).
    let __selectedPeriod = null;
    const __yearListCache = new Map();
    const __yearRankCache = new Map();
    const __desktopYearMQ = window.matchMedia('(min-width: 601px)');

    function getAnimeStartYear(anime) {
      const m = String((anime && anime.airedSeason) || '').match(/(?:19|20)\d{2}/);
      return m ? Number(m[0]) : null;
    }

    function isYearFilterAvailable() {
      return YEAR_FILTER_MODES.has(currentCategory);
    }

    function isYearFilterActive() {
      return __selectedYear != null && isYearFilterAvailable();
    }

    function isPeriodFilterAvailable() {
      return currentCategory === 'announced';
    }

    function isPeriodFilterActive() {
      return __selectedPeriod != null && isPeriodFilterAvailable();
    }

    // Mesmo slide horizontal do filtro de ano / setas ←/→.
    function setSelectedPeriod(key, dir) {
      const prev = __selectedPeriod;
      if (prev === key) return;
      const keys = getAnnouncedPeriodList().map(p => p.key);
      const pi = prev == null ? -1 : keys.indexOf(prev);
      const ni = key == null ? -1 : keys.indexOf(key);
      __forcedSlideDir = dir || ((key == null) ? -1 : (prev == null ? 1 : (ni > pi ? 1 : -1)));
      __forcedSlideAxis = 'x';
      __selectedPeriod = key;
      render();
    }

    // ── Filtro por trama (Isekai & Reincarnation) ──
    // Barra logo abaixo da de anos (mesmo visual): Reincarnation, Summoned,
    // VRMMORPG... As tramas vêm de "isekaiPlots" no info.js e um anime pode
    // estar em várias. Combina com o ano: os números de cada trama respeitam
    // o ano filtrado, e a lista de anos respeita a trama filtrada. A posição (#)
    // continua sendo a do ranking completo, igual no filtro de ano.
    const PLOT_FILTER_MODES = new Set(['isekai']);
    let __selectedPlot = null; // chave da trama (ex: 'vrmmorpg')
    const __plotListCache = new Map();
    const __plotIdSetCache = new Map();

    function getPlotDefs(mode) {
      if (mode === 'isekai' && typeof isekaiPlots !== 'undefined' && Array.isArray(isekaiPlots)) return isekaiPlots;
      return [];
    }

    function getPlotIdSet(mode, key) {
      const cacheKey = mode + ':' + key;
      let set = __plotIdSetCache.get(cacheKey);
      if (!set) {
        const def = getPlotDefs(mode).find(p => p.key === key);
        set = new Set(def && Array.isArray(def.ids) ? def.ids : []);
        __plotIdSetCache.set(cacheKey, set);
      }
      return set;
    }

    function animeHasPlot(mode, key, id) {
      return getPlotIdSet(mode, key).has(id);
    }

    function isPlotFilterAvailable() {
      return PLOT_FILTER_MODES.has(currentCategory) && getPlotDefs(currentCategory).length > 0;
    }

    function isPlotFilterActive() {
      return __selectedPlot != null && isPlotFilterAvailable();
    }

    // Dados da lista já filtrados só pela trama (usado nos totais da barra de anos).
    function getPlotScopedData(mode) {
      const data = getFilteredData(mode);
      if (mode === currentCategory && isPlotFilterActive()) {
        return data.filter(a => animeHasPlot(mode, __selectedPlot, a.id));
      }
      return data;
    }

    // Tramas da lista atual, na ordem do info.js, já respeitando o ano filtrado:
    // [{ key, label, count }].
    function getPlotList(mode = currentCategory) {
      const year = (mode === currentCategory && isYearFilterActive()) ? __selectedYear : null;
      const cacheKey = mode + ':' + (year != null ? year : '');
      if (__plotListCache.has(cacheKey)) return __plotListCache.get(cacheKey);
      const data = getFilteredData(mode).filter(a => year == null || getAnimeStartYear(a) === year);
      const list = getPlotDefs(mode).map(def => ({
        key: def.key,
        label: def.label,
        count: data.filter(a => animeHasPlot(mode, def.key, a.id)).length
      }));
      __plotListCache.set(cacheKey, list);
      return list;
    }

    // Mesmo slide horizontal do filtro de ano. "dir" força a direção (setas, com loop).
    function setSelectedPlot(key, dir) {
      const prev = __selectedPlot;
      if (prev === key) return;
      const keys = getPlotDefs(currentCategory).map(p => p.key);
      const pi = prev == null ? -1 : keys.indexOf(prev);
      const ni = key == null ? -1 : keys.indexOf(key);
      __forcedSlideDir = dir || ((key == null) ? -1 : (prev == null ? 1 : (ni > pi ? 1 : -1)));
      __forcedSlideAxis = 'x';
      __selectedPlot = key;
      // O ano escolhido some se não tiver nenhum anime nessa trama.
      if (__selectedYear != null && !getYearList().some(([y]) => y === __selectedYear)) __selectedYear = null;
      render();
    }

    function updatePlotBar() {
      let bar = document.getElementById('plotFilterBar');
      const plots = isPlotFilterAvailable() ? getPlotList(currentCategory) : [];
      if (!plots.length) { if (bar) bar.hidden = true; return; }

      if (!bar) {
        if (!container) return;
        bar = document.createElement('nav');
        bar.id = 'plotFilterBar';
        bar.className = 'plot-filter-bar';
        bar.setAttribute('aria-label', 'Filtrar por trama');
        bar.addEventListener('click', e => {
          const chip = e.target.closest('.plot-chip');
          if (!chip || chip.disabled) return;
          chip.blur();
          const key = chip.dataset.plot || null;
          setSelectedPlot(key === __selectedPlot ? null : key);
        });
        // A roda do mouse rola as tramas quando elas não cabem na tela.
        bar.addEventListener('wheel', e => {
          const track = bar.querySelector('.plot-track');
          if (!track || track.scrollWidth <= track.clientWidth) return;
          e.preventDefault();
          track.scrollLeft += e.deltaY || e.deltaX;
        }, { passive: false });
        container.insertAdjacentElement('beforebegin', bar);
      }
      // Fica sempre logo abaixo da barra de anos (ou colada na lista, sem ela).
      const yearBar = document.getElementById('yearFilterBar');
      if (yearBar && !yearBar.hidden) {
        if (bar.previousElementSibling !== yearBar) yearBar.insertAdjacentElement('afterend', bar);
      } else if (bar.nextElementSibling !== container) {
        container.insertAdjacentElement('beforebegin', bar);
      }
      bar.classList.toggle('no-year-bar', !yearBar || yearBar.hidden);

      const sig = currentCategory + '|' + (isYearFilterActive() ? __selectedYear : '')
        + '|' + plots.map(p => p.key + ':' + p.count).join('|');
      if (bar.dataset.sig !== sig) {
        bar.dataset.sig = sig;
        const year = isYearFilterActive() ? __selectedYear : null;
        const total = getFilteredData(currentCategory).filter(a => year == null || getAnimeStartYear(a) === year).length;
        bar.innerHTML = `
          <button type="button" class="plot-chip plot-all" data-plot="">
            <strong>${total}</strong><span>All plots</span>
          </button>
          <div class="plot-track">
            ${plots.map(p => `
              <button type="button" class="plot-chip plot-col${p.count ? '' : ' is-empty'}" data-plot="${escStudioHtml(p.key)}"
                      ${p.count ? '' : 'disabled'} aria-label="${escStudioHtml(p.label)}: ${p.count} animes">
                <span class="plot-count">${p.count}</span>
                <span class="plot-name">${escStudioHtml(p.label)}</span>
              </button>`).join('')}
          </div>`;
      }

      bar.hidden = false;
      bar.classList.toggle('has-selection', __selectedPlot != null);
      bar.querySelectorAll('.plot-chip').forEach(chip => {
        const on = (chip.dataset.plot || null) === __selectedPlot;
        chip.classList.toggle('active', on);
        chip.setAttribute('aria-pressed', on ? 'true' : 'false');
      });

      const track = bar.querySelector('.plot-track');
      const active = track && track.querySelector('.plot-col.active');
      if (active) {
        const left = active.offsetLeft - (track.clientWidth - active.offsetWidth) / 2;
        track.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
      }
    }

    // Aviso de desenvolvimento: ids do Isekai que ficaram sem nenhuma trama.
    (function warnPlotlessIsekai() {
      try {
        const assigned = new Set();
        getPlotDefs('isekai').forEach(p => (p.ids || []).forEach(id => assigned.add(id)));
        const missing = (typeof isekaiIds !== 'undefined' ? isekaiIds : []).filter(id => !assigned.has(id));
        if (missing.length) console.warn('[isekaiPlots] sem trama:', missing.join(', '));
      } catch (err) { /* só aviso */ }
    })();

    // ── Filtro por estúdio (só desktop) ──
    // Segunda barra logo abaixo da de anos. Os estúdios vêm de "studio" (string,
    // vários separados por / , ; + & ou "and", ex: "Zero-G and Liber" = Zero-G + Liber) e/ou "studios" (formato por temporada) de cada
    // anime. Combina com o ano: a lista de estúdios mostra só os do ano filtrado.
    let __selectedStudio = null; // chave normalizada (minúscula)
    const __studioListCache = new Map();
    const __animeStudioCache = new WeakMap();

    function getAnimeStudios(anime) {
      if (!anime || typeof anime !== 'object') return [];
      if (__animeStudioCache.has(anime)) return __animeStudioCache.get(anime);
      const meta = ANIME_STATIC_META[anime.id] || {};
      const names = [];
      const pushNames = raw => {
        String(raw || '').split(/[\/,;+]|\s+&\s+|\s+and\s+/i).forEach(part => {
          const name = part.trim();
          if (name && !/^[-?–—]+$/.test(name) && !/^(tba|tbd|n\/a)$/i.test(name)) names.push(name);
        });
      };
      const studios = anime.studios || meta.studios;
      if (Array.isArray(studios)) {
        studios.forEach(entry => {
          if (typeof entry === 'string') pushNames(entry.includes(':') ? entry.split(':').slice(1).join(':') : entry);
          else if (entry) pushNames(entry.name || entry.studio || entry.value);
        });
      } else if (studios && typeof studios === 'object') {
        Object.values(studios).forEach(pushNames);
      }
      pushNames(anime.studio || meta.studio);
      const seen = new Set();
      const out = [];
      names.forEach(name => {
        const key = name.toLowerCase().replace(/\s+/g, ' ');
        if (!seen.has(key)) { seen.add(key); out.push({ key, name }); }
      });
      __animeStudioCache.set(anime, out);
      return out;
    }

    function isStudioFilterAvailable() {
      return YEAR_FILTER_MODES.has(currentCategory) && __desktopYearMQ.matches;
    }

    function isStudioFilterActive() {
      return __selectedStudio != null && isStudioFilterAvailable();
    }

    // Qualquer filtro de lista (ano, trama e/ou estúdio) ligado.
    function isListFilterActive() {
      return isYearFilterActive() || isPlotFilterActive() || isStudioFilterActive();
    }

    function matchesActiveListFilters(anime) {
      if (isYearFilterActive() && getAnimeStartYear(anime) !== __selectedYear) return false;
      if (isPlotFilterActive() && !animeHasPlot(currentCategory, __selectedPlot, anime.id)) return false;
      if (isStudioFilterActive() && !getAnimeStudios(anime).some(s => s.key === __selectedStudio)) return false;
      return true;
    }

    // Estúdios da lista atual (já respeitando o ano filtrado), do mais
    // frequente pro menos: [{ key, name, count }].
    function getStudioList(mode = currentCategory) {
      const year = isYearFilterActive() ? __selectedYear : null;
      const cacheKey = mode + ':' + (year != null ? year : '');
      if (__studioListCache.has(cacheKey)) return __studioListCache.get(cacheKey);
      const counts = new Map();
      getFilteredData(mode).forEach(a => {
        const startYear = getAnimeStartYear(a);
        if (year != null && startYear !== year) return;
        const y = Number(startYear) || null;
        getAnimeStudios(a).forEach(({ key, name }) => {
          const entry = counts.get(key);
          if (!entry) {
            counts.set(key, { key, name, count: 1, firstYear: y, lastYear: y });
            return;
          }
          entry.count++;
          if (y) {
            entry.firstYear = entry.firstYear ? Math.min(entry.firstYear, y) : y;
            entry.lastYear = entry.lastYear ? Math.max(entry.lastYear, y) : y;
          }
        });
      });
      const list = [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
      __studioListCache.set(cacheKey, list);
      return list;
    }

    // Mesmo slide horizontal do filtro de ano. "dir" força a direção
    // (usado nas setas, com loop).
    function setSelectedStudio(key, dir) {
      const prev = __selectedStudio;
      if (prev === key) return;
      const keys = getStudioList().map(s => s.key);
      const pi = prev == null ? -1 : keys.indexOf(prev);
      const ni = key == null ? -1 : keys.indexOf(key);
      __forcedSlideDir = dir || ((key == null) ? -1 : (prev == null ? 1 : (ni > pi ? 1 : -1)));
      __forcedSlideAxis = 'x';
      __selectedStudio = key;
      render();
    }

    // ── Painel "Search" do filtro de estúdio ──
    // Com muitos estúdios a trilha fica longa; o painel lista todos numa grade,
    // com busca por nome e ordenação (mais/menos animes, A–Z, Z–A, ano).
    const STUDIO_SORTS = {
      count: null, // ordem padrão do getStudioList
      fewest: (a, b) => a.count - b.count || a.name.localeCompare(b.name),
      az: (a, b) => a.name.localeCompare(b.name),
      za: (a, b) => b.name.localeCompare(a.name),
      // Pelo anime mais recente / mais antigo de cada estúdio; sem ano vai pro fim.
      newest: (a, b) => (b.lastYear || 0) - (a.lastYear || 0) || b.count - a.count || a.name.localeCompare(b.name),
      oldest: (a, b) => (a.firstYear || 9999) - (b.firstYear || 9999) || b.count - a.count || a.name.localeCompare(b.name)
    };
    let __studioPanelSort = 'count';
    let __studioPanelQuery = '';

    function escStudioHtml(str) {
      return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function closeStudioPanel() {
      const bar = document.getElementById('studioFilterBar');
      if (!bar) return;
      const panel = bar.querySelector('.studio-panel');
      if (panel) panel.hidden = true;
      bar.classList.remove('panel-open');
      const btn = bar.querySelector('.studio-browse');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }

    function renderStudioPanelList() {
      const bar = document.getElementById('studioFilterBar');
      const listEl = bar && bar.querySelector('.studio-panel-list');
      if (!listEl) return;
      const all = getStudioList();
      const q = __studioPanelQuery.trim().toLowerCase();
      let studios = all.filter(s => !q || s.name.toLowerCase().includes(q));
      const compare = STUDIO_SORTS[__studioPanelSort];
      if (compare) studios = [...studios].sort(compare);
      // Em Newest/Oldest o número à direita é o ano usado na ordem.
      const sideValue = s => __studioPanelSort === 'newest' ? (s.lastYear || '—')
        : __studioPanelSort === 'oldest' ? (s.firstYear || '—') : s.count;
      listEl.innerHTML = studios.length
        ? studios.map(s => `
            <button type="button" class="studio-opt${s.key === __selectedStudio ? ' active' : ''}" data-studio="${escStudioHtml(s.key)}">
              <span class="studio-opt-name">${escStudioHtml(s.name)}</span>
              <span class="studio-opt-count">${sideValue(s)}</span>
            </button>`).join('')
        : '<p class="studio-panel-empty">No studios found</p>';
      bar.querySelectorAll('.studio-sort').forEach(b => b.classList.toggle('active', b.dataset.sort === __studioPanelSort));
    }

    function openStudioPanel() {
      const bar = document.getElementById('studioFilterBar');
      const panel = bar && bar.querySelector('.studio-panel');
      if (!panel) return;
      __studioPanelQuery = '';
      const input = panel.querySelector('.studio-panel-search');
      if (input) {
        input.value = '';
        input.closest('.search-box-drawer').classList.remove('has-value');
      }
      renderStudioPanelList();
      panel.hidden = false;
      bar.classList.add('panel-open');
      const btn = bar.querySelector('.studio-browse');
      if (btn) btn.setAttribute('aria-expanded', 'true');
      const activeOpt = panel.querySelector('.studio-opt.active');
      if (activeOpt) activeOpt.scrollIntoView({ block: 'nearest' });
      if (input) input.focus({ preventScroll: true });
    }

    function createStudioBar() {
      const bar = document.createElement('nav');
      bar.id = 'studioFilterBar';
      bar.className = 'studio-filter-bar';
      bar.setAttribute('aria-label', 'Filtrar por estúdio');
      bar.innerHTML = `
        <div class="studio-bar-main"></div>
        <div class="studio-panel" hidden>
          <div class="studio-panel-head">
            <div class="search-box-drawer">
              <span class="search-icon-shell">
                <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
              </span>
              <div class="search-input-ghost-wrap">
                <input type="text" class="studio-panel-search" placeholder="search studio"
                       autocomplete="off" spellcheck="false" aria-label="Search studio">
              </div>
            </div>
            <div class="studio-panel-sort" role="group" aria-label="Sort">
              <button type="button" class="studio-sort active" data-sort="count">Most animes</button>
              <button type="button" class="studio-sort" data-sort="fewest">Fewest animes</button>
              <button type="button" class="studio-sort" data-sort="az">A–Z</button>
              <button type="button" class="studio-sort" data-sort="za">Z–A</button>
              <button type="button" class="studio-sort" data-sort="newest">Newest</button>
              <button type="button" class="studio-sort" data-sort="oldest">Oldest</button>
            </div>
            <button type="button" class="drawer-close studio-panel-close" aria-label="Fechar">
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
            </button>
          </div>
          <div class="studio-panel-list"></div>
        </div>`;

      bar.addEventListener('click', e => {
        if (e.target.closest('.studio-browse')) {
          if (bar.classList.contains('panel-open')) closeStudioPanel();
          else openStudioPanel();
          return;
        }
        if (e.target.closest('.studio-panel-close')) {
          closeStudioPanel();
          return;
        }
        const sortBtn = e.target.closest('.studio-sort');
        if (sortBtn) {
          __studioPanelSort = sortBtn.dataset.sort in STUDIO_SORTS ? sortBtn.dataset.sort : 'count';
          renderStudioPanelList();
          return;
        }
        const opt = e.target.closest('.studio-opt');
        if (opt) {
          const key = opt.dataset.studio || null;
          closeStudioPanel();
          setSelectedStudio(key === __selectedStudio ? null : key);
          return;
        }
        if (e.target.closest('.studio-panel')) return;
        const chip = e.target.closest('.studio-chip');
        if (!chip) return;
        chip.blur();
        const key = chip.dataset.studio || null;
        setSelectedStudio(key === __selectedStudio ? null : key);
      });

      const panel = bar.querySelector('.studio-panel');
      const input = bar.querySelector('.studio-panel-search');
      input.addEventListener('input', () => {
        __studioPanelQuery = input.value;
        input.closest('.search-box-drawer').classList.toggle('has-value', !!input.value);
        renderStudioPanelList();
      });

      // Teclado dentro do painel: nada daqui vaza pro handler global (←/→/↑/↓
      // trocariam de lista/ano). Enter na busca escolhe o 1º resultado; ↓ vai
      // pra grade; setas percorrem os estúdios; Esc fecha.
      panel.addEventListener('keydown', e => {
        if (e.key.startsWith('Arrow') || e.key === 'Escape') e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          closeStudioPanel();
          const btn = bar.querySelector('.studio-browse');
          if (btn) btn.focus();
          return;
        }
        const opts = Array.from(panel.querySelectorAll('.studio-opt'));
        if (e.target === input) {
          if (e.key === 'Enter' && opts.length) {
            e.preventDefault();
            opts[0].click();
          } else if (e.key === 'ArrowDown' && opts.length) {
            e.preventDefault();
            opts[0].focus();
          }
          return;
        }
        const idx = opts.indexOf(e.target);
        if (idx === -1 || !e.key.startsWith('Arrow')) return;
        e.preventDefault();
        const firstTop = opts[0].offsetTop;
        const cols = Math.max(1, opts.filter(o => o.offsetTop === firstTop).length);
        let next = idx;
        if (e.key === 'ArrowRight') next = idx + 1;
        else if (e.key === 'ArrowLeft') next = idx - 1;
        else if (e.key === 'ArrowDown') next = idx + cols;
        else if (e.key === 'ArrowUp') next = idx - cols;
        if (next < 0) { input.focus(); return; }
        if (next >= opts.length) next = e.key === 'ArrowDown' ? idx : opts.length - 1;
        opts[next].focus();
      });

      // Clique fora do painel fecha.
      document.addEventListener('click', e => {
        if (!bar.classList.contains('panel-open')) return;
        if (e.target.closest && e.target.closest('#studioFilterBar')) return;
        closeStudioPanel();
      });

      // A roda do mouse rola os estúdios quando eles não cabem na tela.
      bar.addEventListener('wheel', e => {
        if (e.target.closest && e.target.closest('.studio-panel')) return;
        const track = bar.querySelector('.studio-track');
        if (!track || track.scrollWidth <= track.clientWidth) return;
        e.preventDefault();
        track.scrollLeft += e.deltaY || e.deltaX;
      }, { passive: false });

      return bar;
    }

    function updateStudioBar() {
      let bar = document.getElementById('studioFilterBar');
      const studios = isStudioFilterAvailable() ? getStudioList(currentCategory) : [];
      if (!studios.length) {
        if (bar) { closeStudioPanel(); bar.hidden = true; }
        return;
      }

      if (!bar) {
        if (!container) return;
        bar = createStudioBar();
        container.insertAdjacentElement('beforebegin', bar);
      }
      // Fica sempre logo abaixo da barra de anos (ou colada na lista, sem ela).
      const yearBar = document.getElementById('yearFilterBar');
      if (yearBar && !yearBar.hidden) {
        if (bar.previousElementSibling !== yearBar) yearBar.insertAdjacentElement('afterend', bar);
      } else if (bar.nextElementSibling !== container) {
        container.insertAdjacentElement('beforebegin', bar);
      }
      bar.classList.toggle('no-year-bar', !yearBar || yearBar.hidden);

      const main = bar.querySelector('.studio-bar-main');
      const sig = currentCategory + '|' + studios.map(s => s.key + ':' + s.count).join('|');
      if (bar.dataset.sig !== sig) {
        bar.dataset.sig = sig;
        main.innerHTML = `
          <button type="button" class="studio-chip studio-all" data-studio="">
            <strong>${studios.length}</strong><span>All studios</span>
          </button>
          <div class="studio-track">
            ${studios.map(s => `
              <button type="button" class="studio-chip studio-col" data-studio="${escStudioHtml(s.key)}"
                      aria-label="${escStudioHtml(s.name)}: ${s.count} animes">
                <span class="studio-count">${s.count}</span>
                <span class="studio-name">${escStudioHtml(s.name)}</span>
              </button>`).join('')}
          </div>
          <button type="button" class="studio-browse" aria-haspopup="true"
                  aria-expanded="${bar.classList.contains('panel-open') ? 'true' : 'false'}">
            <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="8.5" cy="8.5" r="5.5"/><path d="M13 13l4.5 4.5"/></svg>
            <span>Search</span>
          </button>`;
        if (bar.classList.contains('panel-open')) renderStudioPanelList();
      }

      bar.hidden = false;
      bar.classList.toggle('has-selection', __selectedStudio != null);
      main.querySelectorAll('.studio-chip').forEach(chip => {
        const on = (chip.dataset.studio || null) === __selectedStudio;
        chip.classList.toggle('active', on);
        chip.setAttribute('aria-pressed', on ? 'true' : 'false');
      });

      const track = main.querySelector('.studio-track');
      const active = track && track.querySelector('.studio-col.active');
      if (active) {
        const left = active.offsetLeft - (track.clientWidth - active.offsetWidth) / 2;
        track.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
      }
    }

    // Dados da lista já com os filtros de ano/estúdio aplicados (só pro render;
    // getFilteredData(...) continua intacto pois outras partes dependem dele).
    function getRenderData(mode) {
      const data = getFilteredData(mode);
      if (mode === currentCategory && isListFilterActive()) {
        return data.filter(matchesActiveListFilters);
      }
      return data;
    }

    // Posição do anime na lista COMPLETA (sem filtro de ano).
    function getYearRank(mode, id) {
      if (mode === 'all') return globalRankMap[id] || null;
      let map = __yearRankCache.get(mode);
      if (!map) {
        map = new Map();
        getFilteredData(mode).forEach((a, i) => { if (!map.has(a.id)) map.set(a.id, i + 1); });
        __yearRankCache.set(mode, map);
      }
      return map.get(id) || null;
    }

    // Índice usado pro Top 3 (ouro/prata/bronze): com filtro de ano usa a
    // posição na lista completa, não a posição dentro da lista filtrada.
    function getCardRankIndex(anime, mode, idx) {
      if (isListFilterActive() && YEAR_RANK_KEEP_MODES.has(mode)) {
        const r = getYearRank(mode, anime.id);
        if (r) return r - 1;
      }
      return idx;
    }

    // O número do card vem de um counter CSS; com filtro, força o número
    // da lista completa em cada card (counter-set roda depois do increment).
    function applyYearRankNumbers(list) {
      if (!list) return;
      const keep = isListFilterActive() && YEAR_RANK_KEEP_MODES.has(currentCategory);
      list.querySelectorAll('.anime-item').forEach(item => {
        const rank = keep ? getYearRank(currentCategory, item.id) : null;
        if (rank) item.style.setProperty('counter-set', 'item ' + rank);
        else item.style.removeProperty('counter-set');
      });
    }

    // Troca o ano filtrado com o mesmo slide horizontal das setas ←/→:
    // ano maior entra pela direita, menor pela esquerda ("limpar" volta
    // pela esquerda). "dir" força a direção (usado no loop 2026 → 1995).
    function setSelectedYear(year, dir) {
      const prev = __selectedYear;
      if (prev === year) return;
      __forcedSlideDir = dir || ((year == null) ? -1 : (prev == null ? 1 : (year > prev ? 1 : -1)));
      __forcedSlideAxis = 'x';
      __selectedYear = year;
      // O estúdio escolhido some se não tiver nenhum anime no novo ano.
      if (__selectedStudio != null && !getStudioList().some(s => s.key === __selectedStudio)) __selectedStudio = null;
      // A trama escolhida some se não tiver nenhum anime no novo ano.
      if (__selectedPlot != null && isPlotFilterAvailable()
          && !getPlotList().some(p => p.key === __selectedPlot && p.count > 0)) __selectedPlot = null;
      render();
    }

    // Anos da lista (respeitando a trama filtrada, se houver).
    function getYearList(mode = currentCategory) {
      const plot = (mode === currentCategory && isPlotFilterActive()) ? __selectedPlot : null;
      const cacheKey = mode + ':' + (plot || '');
      if (__yearListCache.has(cacheKey)) return __yearListCache.get(cacheKey);
      const counts = new Map();
      getFilteredData(mode).forEach(a => {
        if (plot && !animeHasPlot(mode, plot, a.id)) return;
        const y = getAnimeStartYear(a);
        if (y != null) counts.set(y, (counts.get(y) || 0) + 1);
      });
      const list = [...counts.entries()].sort((a, b) => a[0] - b[0]);
      __yearListCache.set(cacheKey, list);
      return list;
    }

    function updateYearBar() {
      let bar = document.getElementById('yearFilterBar');
      const periodMode = isPeriodFilterAvailable();
      const periods = periodMode ? getAnnouncedPeriodList() : [];
      const years = (!periodMode && isYearFilterAvailable()) ? getYearList(currentCategory) : [];
      if (!years.length && !periods.length) { if (bar) bar.hidden = true; return; }

      if (!bar) {
        if (!container) return;
        bar = document.createElement('nav');
        bar.id = 'yearFilterBar';
        bar.className = 'year-filter-bar';
        bar.setAttribute('aria-label', 'Filtrar por ano');
        bar.addEventListener('click', e => {
          const chip = e.target.closest('.year-chip');
          if (!chip) return;
          chip.blur();
          if (bar.dataset.mode === 'announced') {
            const p = chip.dataset.period || null;
            setSelectedPeriod(p === __selectedPeriod ? null : p);
            return;
          }
          const y = chip.dataset.year ? Number(chip.dataset.year) : null;
          setSelectedYear(y === __selectedYear ? null : y);
        });
        // A roda do mouse rola os anos quando eles não cabem na tela.
        bar.addEventListener('wheel', e => {
          const track = bar.querySelector('.year-track');
          if (!track || track.scrollWidth <= track.clientWidth) return;
          e.preventDefault();
          track.scrollLeft += e.deltaY || e.deltaX;
        }, { passive: false });
        container.insertAdjacentElement('beforebegin', bar);
      }

      bar.classList.toggle('is-period', periodMode);
      if (periodMode) {
        const sig = periods.map(p => p.key + ':' + p.count).join('|');
        if (bar.dataset.mode !== 'announced' || bar.dataset.sig !== sig) {
          bar.dataset.mode = 'announced';
          bar.dataset.sig = sig;
          const max = Math.max(...periods.map(p => p.count));
          const total = periods.reduce((n, p) => n + p.count, 0);
          bar.innerHTML = `
            <button type="button" class="year-chip year-all" data-period="">
              <strong>${total}</strong><span>All</span>
            </button>
            <div class="year-track">
              ${periods.map(p => `
                <button type="button" class="year-chip year-col period-col" data-period="${p.key}"
                        style="--h:${p.count / max}; --period-color:${p.color}" aria-label="${p.label}: ${p.count} animes">
                  <span class="year-count">${p.count}</span>
                  <span class="year-graph"><i></i></span>
                  <span class="year-label">${p.label}</span>
                </button>`).join('')}
            </div>`;
        }
        bar.hidden = false;
        bar.classList.toggle('has-selection', __selectedPeriod != null);
        bar.querySelectorAll('.year-chip').forEach(chip => {
          const on = (chip.dataset.period || null) === __selectedPeriod;
          chip.classList.toggle('active', on);
          chip.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        const ptrack = bar.querySelector('.year-track');
        const pactive = ptrack && ptrack.querySelector('.year-col.active');
        if (pactive) {
          const left = pactive.offsetLeft - (ptrack.clientWidth - pactive.offsetWidth) / 2;
          ptrack.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
        }
        return;
      }

      // Cada lista tem seus próprios anos (e cada trama, dentro do Isekai): reconstrói ao trocar.
      const yearBarKey = currentCategory + '|' + (isPlotFilterActive() ? __selectedPlot : '');
      if (bar.dataset.mode !== yearBarKey) {
        delete bar.dataset.sig;
        bar.dataset.mode = yearBarKey;
        const max = Math.max(...years.map(([, count]) => count));
        const total = getPlotScopedData(currentCategory).length;
        bar.innerHTML = `
          <button type="button" class="year-chip year-all" data-year="">
            <strong>${total}</strong><span>Animes</span>
          </button>
          <div class="year-track">
            ${years.map(([year, count]) => `
              <button type="button" class="year-chip year-col" data-year="${year}"
                      style="--h:${count / max}" aria-label="${year}: ${count} animes">
                <span class="year-count">${count}</span>
                <span class="year-graph"><i></i></span>
                <span class="year-label">${year}</span>
              </button>`).join('')}
          </div>`;
      }

      bar.hidden = false;
      bar.classList.toggle('has-selection', __selectedYear != null);
      bar.querySelectorAll('.year-chip').forEach(chip => {
        const year = chip.dataset.year ? Number(chip.dataset.year) : null;
        const on = year === __selectedYear;
        chip.classList.toggle('active', on);
        chip.setAttribute('aria-pressed', on ? 'true' : 'false');
      });

      const track = bar.querySelector('.year-track');
      const active = track.querySelector('.year-col.active');
      if (active) {
        const left = active.offsetLeft - (track.clientWidth - active.offsetWidth) / 2;
        track.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
      }
    }

    // Ao cruzar o breakpoint, o filtro continua ligado; só re-renderiza pra
    // recalcular o layout da barra.
    __desktopYearMQ.addEventListener('change', () => {
      if (typeof render === 'function' && (YEAR_FILTER_MODES.has(currentCategory) || currentCategory === 'announced')) render();
    });
    let isDrawerOpen = false;

    const hashMap = {
      all: '',
      romance: 'romance-drama',
      isekai: 'isekai-reincarnation',
      sports: 'sports-anime',
      mecha: 'mecha-cyberpunk',
      watching: 'watching',
      incomplete: 'incomplete',
      plan: 'plan-to-watch',
      announced: 'announced-sequels',
      upcoming: 'upcoming-animes',
      favEpisodes: 'favorite-episodes',
      trueCharacters: 'true-characters',
      seasonRanks: 'season-movie-ranks',
    };

    function getModeFromHash() {
      const h = (location.hash || '').replace('#', '').trim();
      if (!h) return 'all';
      for (const [mode, slug] of Object.entries(hashMap)) {
        if (slug && slug === h) return UNAVAILABLE_MODES.has(mode) ? 'all' : (mode === 'upcoming' ? 'announced' : mode);
      }
      return 'all';
    }

    function makeFallbackLabel(title) {
      const clean = String(title || 'Anime').replace(/[^\p{L}\p{N}\s]+/gu, ' ').trim();
      if (!clean) return 'ANIME';
      const words = clean.split(/\s+/).filter(Boolean).slice(0, 2);
      return words.map(word => word[0]).join('').toUpperCase() || 'ANIME';
    }

    const __mobilePosterLoading = window.matchMedia('(max-width: 760px)').matches;

    // Antecipa aproximadamente uma tela. Assim as capas logo abaixo já
    // chegam prontas sem disputar conexão com dezenas de cards distantes.
    const __posterAheadMargin = Math.max(
      __mobilePosterLoading ? 600 : 950,
      Math.round(window.innerHeight * (__mobilePosterLoading ? 1.0 : 1.15))
    );
    const __posterBehindMargin = __mobilePosterLoading ? 300 : 400;

    const posterObserver = ('IntersectionObserver' in window)
      ? new IntersectionObserver((entries, observer) => {
          entries.forEach(entry => {
            if (entry.isIntersecting) {
              entry.target.dataset.posterVisible = entry.boundingClientRect.bottom >= 0
                && entry.boundingClientRect.top <= window.innerHeight ? '1' : '0';
              startLoadingPoster(entry.target);
              observer.unobserve(entry.target);
            }
          });
        }, {
          rootMargin: `${__posterBehindMargin}px 0px ${__posterAheadMargin}px 0px`,
          threshold: 0
        })
      : null;

    // Pausa o wallpaper borrado (.anime-item-ambient) dos cards que estão
    // longe da tela (ver "ambient-offscreen" no CSS) e liga de volta
    // quando eles se aproximam. Ao contrário do posterObserver acima
    // (que só carrega a imagem uma vez e para de observar), este fica
    // observando pra sempre — a visibilidade muda toda hora conforme o
    // usuário rola a lista pra cima e pra baixo. Margem moderada em relação ao
    // poster (80px) porque aqui o objetivo é manter só uma vizinhança
    // pequena da tela com blur ativo ao mesmo tempo, não só antecipar o
    // carregamento da imagem.
    const ambientVisibilityObserver = ('IntersectionObserver' in window)
      ? new IntersectionObserver((entries) => {
          entries.forEach(entry => {
            entry.target.classList.toggle('ambient-offscreen', !entry.isIntersecting);
          });
        }, { rootMargin: '400px 0px', threshold: 0 })
      : null;

    let __posterRenderGeneration = 0;
    const __cardPosterCache = new Map();
    const __ambientPosterCache = new Map();
    let __posterWorker = null;
    let __posterWorkerDisabled = false;
    let __posterWorkerId = 0;
    const __posterWorkerRequests = new Map();
    function getPosterWorker() {
      if (__posterWorker || __posterWorkerDisabled) return __posterWorker;
      if (!window.Worker || !window.OffscreenCanvas || !window.createImageBitmap) {
        __posterWorkerDisabled = true;
        return null;
      }
      try {
        const source = `
          self.onmessage = async ({data}) => {
            const {id, bitmap, maxSide} = data;
            try {
              const scale = Math.min(1, (maxSide || 480) / Math.max(bitmap.width, bitmap.height));
              const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
              const ctx = canvas.getContext('2d', {alpha:false});
              ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
              const poster = scale < 1 ? await canvas.convertToBlob({type:'image/webp',quality:0.92}) : null;
              // Fundo em baixa resolução, com o blur já incorporado nos pixels.
              const glow = new OffscreenCanvas(192, 108);
              const gx = glow.getContext('2d', {alpha:false});
              let ambient = null;
              if (!data.skipAmbient && 'filter' in gx) {
                gx.fillStyle = '#050505';
                gx.fillRect(0,0,192,108);
                gx.filter = 'blur(8px) brightness(0.55)';
                const cover = Math.max(224 / bitmap.width, 140 / bitmap.height);
                const w = bitmap.width * cover, h = bitmap.height * cover;
                gx.drawImage(bitmap, (192-w)/2, (108-h)/2, w, h);
                ambient = await glow.convertToBlob({type:'image/webp',quality:0.78});
              }
              self.postMessage({id, poster, ambient});
            } catch (error) { self.postMessage({id, error:String(error)}); }
            finally { bitmap.close(); }
          };
        `;
        const url = URL.createObjectURL(new Blob([source], {type:'text/javascript'}));
        try { __posterWorker = new Worker(url); } finally { URL.revokeObjectURL(url); }
        __posterWorker.onmessage = ({data}) => {
          const pending = __posterWorkerRequests.get(data.id);
          if (!pending) return;
          __posterWorkerRequests.delete(data.id);
          clearTimeout(pending.timer);
          if (data.error) pending.reject(new Error(data.error));
          else pending.resolve(data);
        };
        __posterWorker.onerror = () => {
          __posterWorkerDisabled = true;
          __posterWorker.terminate();
          __posterWorker = null;
          __posterWorkerRequests.forEach(pending => { clearTimeout(pending.timer); pending.reject(new Error('Worker indisponível')); });
          __posterWorkerRequests.clear();
        };
      } catch (error) { __posterWorkerDisabled = true; }
      return __posterWorker;
    }
    async function bakePosterInWorker(img) {
      const worker = getPosterWorker();
      if (!worker) return null;
      const bitmap = await createImageBitmap(img);
      const id = ++__posterWorkerId;
      // Tamanho alvo = tamanho real do card na tela x densidade de pixels do
      // aparelho. Antes era fixo em 480px: no celular o card ocupa ~370px de
      // largura (x2 ou x3 de DPR), então a imagem era reduzida e depois
      // esticada, ficando borrada.
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const shown = Math.max(img.clientWidth || 0, img.clientHeight || 0);
      const maxSide = Math.max(480, Math.min(1100, Math.ceil(shown * dpr)));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { __posterWorkerRequests.delete(id); reject(new Error('Worker timeout')); }, 10000);
        __posterWorkerRequests.set(id, {resolve, reject, timer});
        try { worker.postMessage({id, bitmap, maxSide, skipAmbient: __MOBILE_LITE}, [bitmap]); }
        catch (error) { clearTimeout(timer); __posterWorkerRequests.delete(id); bitmap.close(); reject(error); }
      });
    }
    const __posterLoadJobs = [];
    let __posterLoadFrame = 0;
    const __posterOptimizeJobs = [];
    let __posterOptimizeScheduled = false;
    let __posterOptimizePausedUntil = 0;
    let __posterOptimizeResumeTimer = 0;

    // O navegador agenda os downloads. Uma imagem lenta nunca segura as próximas.
    function queuePosterLoadStart(task, generation) {
      __posterLoadJobs.push({ task, generation });
      if (__posterLoadFrame) return;
      const drain = () => {
        __posterLoadFrame = 0;
        let started = 0;
        while (__posterLoadJobs.length && started < (__mobilePosterLoading ? 10 : 12)) {
          const job = __posterLoadJobs.shift();
          if (job.generation !== __posterRenderGeneration) continue;
          job.task();
          started++;
        }
        if (__posterLoadJobs.length) __posterLoadFrame = requestAnimationFrame(drain);
      };
      __posterLoadFrame = requestAnimationFrame(drain);
    }

    // Reduz texturas grandes somente depois de exibir a capa, uma por vez.
    // O cache da sessão evita converter a mesma capa em cada troca de lista.
    function schedulePosterOptimization(img) {
      if (img.dataset.cardOptimized === '1' || img.dataset.cardOptimizing === '1') return;
      img.dataset.cardOptimizing = '1';
      __posterOptimizeJobs.push({ img, generation: __posterRenderGeneration });
      runPosterOptimizationQueue();
    }
    function runPosterOptimizationQueue() {
      if (__posterOptimizeScheduled || !__posterOptimizeJobs.length) return;
      const wait = __posterOptimizePausedUntil - performance.now();
      if (wait > 0) {
        if (!__posterOptimizeResumeTimer) {
          __posterOptimizeResumeTimer = window.setTimeout(() => {
            __posterOptimizeResumeTimer = 0;
            runPosterOptimizationQueue();
          }, Math.ceil(wait));
        }
        return;
      }
      __posterOptimizeScheduled = true;
      const run = async () => {
        if (document.hidden || window.__scrollingNow || document.body.classList.contains('is-scrolling-ambient')) {
          __posterOptimizeScheduled = false;
          return;
        }
        const job = __posterOptimizeJobs.shift();
        try {
          if (job && job.img.isConnected && job.generation === __posterRenderGeneration) {
            await optimizeAllRankCardPoster(job.img);
          }
        } catch (e) {
          // Canvas pode ser bloqueado para uma imagem externa; a capa original continua visível.
          if (job) job.img.dataset.cardOptimized = '1';
        } finally {
          if (job) delete job.img.dataset.cardOptimizing;
          __posterOptimizeScheduled = false;
          runPosterOptimizationQueue();
        }
      };
      if ('requestIdleCallback' in window) requestIdleCallback(run);
      else setTimeout(run, 100);
    }
    document.addEventListener('myhtml:scroll-idle', runPosterOptimizationQueue);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) runPosterOptimizationQueue(); });

    async function optimizeAllRankCardPoster(img) {
      const src = img.getAttribute('data-src');
      img.dataset.cardOptimized = '1';
      if (__cardPosterCache.has(src)) { img.src = __cardPosterCache.get(src); img.__paintPoster?.(); return; }
      if (__cardPosterCache.size >= 240) return;
      const baked = await bakePosterInWorker(img);
      if (baked) {
        const poster = baked.poster ? URL.createObjectURL(baked.poster) : src;
        __cardPosterCache.set(src, poster);
        if (baked.ambient) __ambientPosterCache.set(src, URL.createObjectURL(baked.ambient));
        if (img.isConnected) { img.src = poster; img.__paintPoster?.(); }
        return;
      }
      // Compatibilidade: sem Worker/OffscreenCanvas mantém a capa original.
      // Não volta a converter arquivos grandes na thread do scroll.
    }

    // Capas reaproveitadas do cache (blob: já otimizado) podiam ficar
    // sem ser pintadas ao trocar de lista — o card ficava preto até o
    // hover (que ativa will-change). Simula esse mesmo "empurrão" por
    // alguns frames para forçar a nova camada a ser rasterizada.
    function kickThumbRepaint(img) {
      if (img.__kicking) return;
      img.__kicking = true;
      img.style.willChange = 'transform';
      img.style.backfaceVisibility = 'hidden';
      requestAnimationFrame(() => requestAnimationFrame(() => {
        img.style.willChange = '';
        img.style.backfaceVisibility = '';
        img.__kicking = false;
      }));
    }

    function startLoadingPoster(wrap, immediate = false) {
      const img = wrap.querySelector('img.thumb');
      const fallback = wrap.querySelector('.poster-fallback');
      if (!img || !fallback) return;
      const src = String(img.getAttribute('data-src') || img.getAttribute('src') || '').trim();
      if (!img.__paintPoster) {
        const item = wrap.closest('.anime-item, .fav-ep-card');
        const ambient = (!__MOBILE_LITE && item) ? item.querySelector('.anime-item-ambient, .fav-ep-ambient') : null;
        img.__paintPoster = () => {
          if (!wrap.isConnected || !img.complete || !img.naturalWidth) return;
          wrap.classList.remove('has-fallback');
          wrap.classList.add('poster-loaded');
          img.style.display = 'block';
          img.classList.add('loaded');
          if (ambient && !ambient.hasAttribute('data-ambient-fixed')) {
            // No carrossel dos Peak Episodes, a imagem visível pode mudar
            // sem recriar o card. Usa a origem ativa, não a capa inicial
            // capturada quando o card foi carregado.
            const ambientSource = img.dataset.ambientSource || src;
            const baked = __ambientPosterCache.get(ambientSource);
            const current = baked || img.currentSrc || img.src;
            if (ambient.dataset.paintedSource !== current) {
              ambient.dataset.paintedSource = current;
              ambient.style.backgroundImage = `url("${current}")`;
              ambient.classList.toggle('ambient-baked', !!baked);
              ambient.classList.add('ready');
            }
          }
          if (String(img.currentSrc || img.src || '').startsWith('blob:')) kickThumbRepaint(img);
          schedulePosterOptimization(img);
          // No mobile, baixa o pôster completo ao abrir o lightbox.
        };
        img.addEventListener('load', img.__paintPoster);
        img.addEventListener('error', () => {
          if (!wrap.isConnected) return;
          wrap.classList.add('has-fallback');
          wrap.classList.remove('poster-loaded');
          fallback.textContent = makeFallbackLabel(img.alt);
          img.style.display = 'none';
        });
      }
      if (img.getAttribute('src')) {
        const cached = __cardPosterCache.get(src);
        if (cached && img.getAttribute('src') !== cached) {
          img.dataset.cardOptimized = '1';
          img.src = cached;
        }
        img.__paintPoster();
        return;
      }
      if (img.__queuedGeneration === __posterRenderGeneration) return;
      img.__queuedGeneration = __posterRenderGeneration;
      const beginLoad = () => {
        if (!wrap.isConnected || !src) return;
        img.loading = 'eager';
        img.fetchPriority = wrap.dataset.posterVisible === '1' ? 'high' : 'low';
        const cached = __cardPosterCache.get(src);
        if (cached) img.dataset.cardOptimized = '1';
        img.src = cached || src;
        img.__paintPoster();
      };
      if (immediate) beginLoad();
      else queuePosterLoadStart(beginLoad, __posterRenderGeneration);
    }

    function initPosterImages(root = document) {
      // Capas já visíveis começam no mesmo frame, sem aguardar o callback
      // assíncrono do IntersectionObserver. As demais continuam lazy.
      const immediateBottom = window.innerHeight + 80;
      root.querySelectorAll('.poster-wrap').forEach(wrap => {
        const rect = wrap.getBoundingClientRect();
        const visibleNow = rect.bottom >= -80 && rect.top <= immediateBottom;
        if (visibleNow) {
          wrap.dataset.posterVisible = '1';
          startLoadingPoster(wrap, true);
        } else if (posterObserver) posterObserver.observe(wrap);
        else startLoadingPoster(wrap);
      });
      if (ambientVisibilityObserver) {
        root.querySelectorAll('li.anime-item').forEach(item => {
          item.classList.add('ambient-offscreen');
          ambientVisibilityObserver.observe(item);
        });
      }
    }

    // Cores de hover por categoria (mesmas cores usadas nos botões do drawer)
    const CATEGORY_HOVER_COLOR = {
      all: '#e2e8f0',
      romance: '#f472b6',
      isekai: '#a78bfa',
      sports: '#facc15',
      mecha: '#38bdf8',
      watching: '#2dd4bf',
      plan: '#f59e0b',
      incomplete: '#f87171',
      announced: '#34d399',
      upcoming: '#a3e635',
      favEpisodes: '#7fb2ff',
      trueCharacters: '#f472b6',
      seasonRanks: '#cbd5e1',
    };

    // Nomes exibidos por categoria (mesmos textos usados no drawer)
    const CATEGORY_LABEL = {
      all: 'All Animes',
      romance: 'Romance Anime',
      isekai: 'Isekai & Reincarnation',
      sports: 'Sport Anime',
      mecha: 'Mecha/Cyberpunk',
      watching: 'Watching Now:',
      plan: 'Plan to Watch',
      incomplete: 'Incomplete',
      announced: 'Announced Sequels:',
      upcoming: 'Upcoming Animes',
      favEpisodes: 'Peak Episodes',
      trueCharacters: 'True Characters',
      seasonRanks: 'Seasons & Movies',
    };

    // Dado o progresso acumulado (cur/tot, somando todas as temporadas),
    // descobre em qual temporada o "cur" cai e retorna o progresso relativo
    // só àquela temporada (ex: cur=26 com seasons=[25,26,...] -> 1/26,
    // já que o episódio 26 é o 1ª da 2ª temporada). Se a temporada em
    // questão também for dividida em "cours" (campo "cours"), desce mais
    // um nível e retorna o progresso relativo ao cour atual em vez da
    // temporada inteira (ex: 2ª metade da temporada -> reinicia do 1).
    // ── Duração de filme (ex: "2h35m") convertida pra minutos ──
    // Usada pra dar uma largura visual proporcional ao filme na barra de
    // progresso, em vez de contar como "1 episódio" de largura (o que
    // ficava minúsculo perto do resto da barra).
    function parseDurationToMinutes(str) {
      if (!str) return null;
      const m = String(str).trim().match(/^(?:(\d+)h)?\s*(?:(\d+)m)?$/i);
      if (!m) return null;
      const h = m[1] ? parseInt(m[1], 10) : 0;
      const mi = m[2] ? parseInt(m[2], 10) : 0;
      if (!h && !mi) return null;
      return h * 60 + mi;
    }

    // 20 minutos "valem" 1 episódio de largura visual na barra.
    const MOVIE_MINUTES_PER_EPISODE_UNIT = 20;

    // Pesos visuais de cada posição do array "seasons": normalmente igual
    // ao próprio número de episódios, mas quando a posição é um filme
    // (ver "movieSeasons"), o peso vira a duração do filme (campo
    // "movieDurations", ex: {5: "2h35m"}) dividida por 20 — assim um
    // filme de 2h35m ocupa um espaço bem maior na barra do que os 20
    // minutos de "1 episódio" comum.
    function computeSeasonVisualWeights(anime) {
      const movieIdxSet = new Set(Array.isArray(anime.movieSeasons) ? anime.movieSeasons : []);
      const weights = anime.seasons.map((epCount, idx) => {
        if (movieIdxSet.has(idx)) {
          const durStr = anime.movieDurations && anime.movieDurations[idx];
          const minutes = parseDurationToMinutes(durStr);
          if (minutes) return Math.max(1, minutes / MOVIE_MINUTES_PER_EPISODE_UNIT);
        }
        return epCount;
      });
      const total = weights.reduce((a, b) => a + b, 0);
      return { weights, total };
    }

    // Mapeia o episódio atual ("cur", contagem real de cliques no +/-)
    // pra uma % de preenchimento que respeita os pesos visuais acima —
    // assim o preenchimento da barra sempre bate certinho com as
    // zonas/marcadores desenhados, mesmo quando um filme "pesa" mais que
    // as outras unidades da barra.
    function computeVisualFillPct(anime, cur) {
      const { weights, total } = computeSeasonVisualWeights(anime);
      if (!total) return 0;
      let acc = 0;
      let visAcc = 0;
      for (let i = 0; i < anime.seasons.length; i++) {
        const epCount = anime.seasons[i];
        const w = weights[i];
        if (cur <= acc + epCount) {
          const fracWithin = epCount > 0 ? Math.max(0, cur - acc) / epCount : 0;
          visAcc += fracWithin * w;
          return Math.max(0, Math.min(100, (visAcc / total) * 100));
        }
        acc += epCount;
        visAcc += w;
      }
      return Math.max(0, Math.min(100, (visAcc / total) * 100));
    }

    function getSeasonRelativeProgress(anime, cur) {
      if (!Array.isArray(anime.seasons) || anime.seasons.length < 1) return null;

      // Só faz sentido pular essa lógica se não há mais de 1 temporada E a
      // única temporada também não tiver divisão em cours (ex: anime de
      // temporada única e sem cour, tipo Frieren: aí cur/tot já basta).
      const hasMultipleSeasons = anime.seasons.length > 1;
      const hasAnyCourSplit = Array.isArray(anime.cours) && anime.cours.some(c => Array.isArray(c) && c.length > 1);
      if (!hasMultipleSeasons && !hasAnyCourSplit) return null;

      let acc = 0;
      for (let i = 0; i < anime.seasons.length; i++) {
        const epCount = anime.seasons[i];
        const isLastSeason = i === anime.seasons.length - 1;
        if (cur <= acc + epCount || isLastSeason) {
          const withinSeason = Math.max(0, cur - acc);

          const courSplit = Array.isArray(anime.cours) ? anime.cours[i] : null;
          if (Array.isArray(courSplit) && courSplit.length > 1) {
            let courAcc = 0;
            for (let c = 0; c < courSplit.length; c++) {
              const courEp = courSplit[c];
              const isLastCour = c === courSplit.length - 1;
              if (withinSeason <= courAcc + courEp || isLastCour) {
                return {
                  seasonIdx: i,
                  withinCur: Math.max(0, withinSeason - courAcc),
                  seasonTot: courEp,
                  isCour: true,
                  courIdx: c,
                };
              }
              courAcc += courEp;
            }
          }

          return { seasonIdx: i, withinCur: withinSeason, seasonTot: epCount, isCour: false };
        }
        acc += epCount;
      }
      return null;
    }

    function parseWatchProgress(anime) {
      if (!anime) return null;
      const infoStr = anime.info;
      const m = infoStr ? String(infoStr).match(/(?:Progress:\s*)?(\d+|-)\s*\/\s*(\d+|-)(?!\d)/i) : null;

      // Quando o anime já tem o campo "seasons", o total de episódios vem da
      // soma das temporadas — não precisa mais escrever "Progress: X/Y" no info.
      const seasonsTotal = (Array.isArray(anime.seasons) && anime.seasons.length)
        ? anime.seasons.reduce((a, b) => a + b, 0)
        : null;

      if (!m && seasonsTotal === null) return null;

      const curRaw = m ? m[1] : '0';
      const cur = curRaw === '-' ? 0 : parseInt(curRaw, 10);
      if (!Number.isFinite(cur)) return null;

      if (seasonsTotal !== null) {
        const pct = Math.max(0, Math.min(100, (cur / seasonsTotal) * 100));
        return { cur, tot: seasonsTotal, pct, curLabel: String(cur), indeterminate: false };
      }

      const totRaw = m[2];
      if (totRaw === '-') {
        // Total ainda não definido (ex: obra em andamento sem episódio final anunciado).
        // Não dá pra calcular %, então a barra usa um estado "indeterminado".
        return { cur, tot: null, pct: null, curLabel: String(cur), indeterminate: true };
      }
      const tot = parseInt(totRaw, 10);
      if (!Number.isFinite(tot) || tot <= 0) return null;
      const pct = Math.max(0, Math.min(100, (cur / tot) * 100));
      return { cur, tot, pct, curLabel: curRaw === '-' ? '-' : String(cur), indeterminate: false };
    }

    // ── Progresso de episódios assistidos (Watching Now) ──
    // Guardado no Supabase: clicar no "+"/"-" salva na nuvem, então o
    // progresso sincroniza entre celular, PC etc. Não altera o arquivo
    // index.html no GitHub — só os números guardados no banco de dados.
    const SUPABASE_URL = 'https://vtvdljmyvlrdokryjzfn.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_yemzUFwZDhwqs7DXGtKOqg_nMYGQO3u';
    let supabaseClient = null;
    let supabaseClientPromise = null;
    function getSupabaseClient() {
      if (supabaseClient) return Promise.resolve(supabaseClient);
      if (supabaseClientPromise) return supabaseClientPromise;
      supabaseClientPromise = new Promise((resolve, reject) => {
        const connect = () => {
          try {
            supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
            resolve(supabaseClient);
          } catch (error) { reject(error); }
        };
        if (window.supabase && window.supabase.createClient) { connect(); return; }
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
        script.async = true;
        const timeout = setTimeout(() => { script.remove(); reject(new Error('Tempo de conexão excedido')); }, 12000);
        script.onload = () => { clearTimeout(timeout); connect(); };
        script.onerror = () => { clearTimeout(timeout); script.remove(); reject(new Error('Falha ao carregar sincronização')); };
        document.head.appendChild(script);
      }).catch(error => { supabaseClientPromise = null; throw error; });
      return supabaseClientPromise;
    }

    // Cache local em memória, preenchido a partir do Supabase na inicialização.
    let watchProgressCache = {};
    const watchProgressEdits = new Set();
    let __watchProgressRevision = 0;
    try {
      const saved = JSON.parse(localStorage.getItem('myhtml_watch_progress_cache') || '{}');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) watchProgressCache = saved;
    } catch (e) {}
    function persistWatchProgressCache() {
      try { localStorage.setItem('myhtml_watch_progress_cache', JSON.stringify(watchProgressCache)); } catch (e) {}
    }

    async function loadWatchProgressOverrides() {
      try {
        const client = await getSupabaseClient();
        const { data, error } = await client
          .from('watching_progress')
          .select('anime_id, current_ep');
        if (error) throw error;
        const cache = {};
        (data || []).forEach(row => { cache[row.anime_id] = row.current_ep; });
        // Não deixa uma resposta antiga apagar cliques feitos enquanto sincronizava.
        watchProgressEdits.forEach(id => { cache[id] = watchProgressCache[id]; });
        const changed = Object.keys({...watchProgressCache, ...cache})
          .some(id => watchProgressCache[id] !== cache[id]);
        if (changed) __watchProgressRevision++;
        watchProgressCache = cache;
        persistWatchProgressCache();
        return changed;
      } catch (e) {
        console.error('Não foi possível carregar o progresso do Supabase:', e);
        return false;
      }
    }

    function getWatchProgressOverride(animeId) {
      const v = watchProgressCache[animeId];
      return Number.isFinite(v) ? v : null;
    }

    async function setWatchProgressOverride(animeId, value) {
      // Atualização otimista: já reflete localmente enquanto salva na nuvem.
      __watchProgressRevision++;
      watchProgressCache[animeId] = value;
      watchProgressEdits.add(animeId);
      persistWatchProgressCache();
      try {
        const client = await getSupabaseClient();
        const { error } = await client
          .from('watching_progress')
          .upsert({ anime_id: animeId, current_ep: value }, { onConflict: 'anime_id' });
        if (error) throw error;
      } catch (e) {
        console.error('Não foi possível salvar o progresso no Supabase:', e);
      }
    }

    // Mesma lógica de troca de pasta usada na busca (searchThumbSrc /
    // marqueeThumbSrc), só que pra pasta "-sequels" — usada nos cards
    // de "Announced Sequels" (mode 'announced' e 'announced-unwatched'),
    // que usam uma imagem diferente da original.
    function sequelsThumbSrc(originalPath, nsKey) {
      if (!originalPath) return originalPath;
      const path = String(originalPath);
      let filename = path.split('/').pop();
      // Entradas extras de nextSeasonMap ("one-piece#2") usam a própria
      // imagem "one-piece#2.webp" (o # vai codificado como %23 na URL).
      if (nsKey && String(nsKey).includes('#')) {
        const ext = filename.includes('.') ? filename.slice(filename.lastIndexOf('.')) : '';
        filename = encodeURIComponent(String(nsKey)) + ext;
      }
      let baseFolder = 'assets/images/myranks-images';
      let folder = 'myranks-sequels';
      if (path.startsWith('assets/images/watchingnow-images/watchingnow/')) { baseFolder = 'assets/images/watchingnow-images'; folder = 'watchingnow-sequels'; }
      else if (path.startsWith('assets/images/plantowatch-images/plantowatch/')) { baseFolder = 'assets/images/plantowatch-images'; folder = 'plantowatch-sequels'; }
      return `${baseFolder}/${folder}/${filename}`;
    }

    // Imagem horizontal usada pelos resultados da busca. No mobile ela
    // também vira o backdrop dos cards cinematográficos.
    function mobileCardSearchThumbSrc(originalPath) {
      if (!originalPath) return originalPath;
      const path = String(originalPath);
      if (path.startsWith('assets/images/extras/best-episodes/') || path.startsWith('assets/images/extras/characters/') || path.startsWith('assets/images/extras/individual-seasons/') || path.startsWith('assets/images/extras/upcoming-animes/') || path.startsWith('assets/images/extras/upcoming-animes/')) return path;
      const filename = path.split('/').pop();
      let baseFolder = 'assets/images/myranks-images';
      let folder = 'myranks-search';
      if (path.startsWith('assets/images/watchingnow-images/watchingnow/')) {
        baseFolder = 'assets/images/watchingnow-images';
        folder = 'watchingnow-search';
      } else if (path.startsWith('assets/images/plantowatch-images/plantowatch/')) {
        baseFolder = 'assets/images/plantowatch-images';
        folder = 'plantowatch-search';
      }
      return baseFolder + '/' + folder + '/' + filename;
    }

    // As imagens de True Characters normalmente são substituídas mantendo
    // o mesmo nome de arquivo. Um identificador por carregamento evita que
    // o navegador/PWA reutilize a versão antiga após apenas atualizar a página.
    const trueCharacterImageRevision = Date.now().toString(36);
    function freshTrueCharacterImageSrc(originalPath) {
      if (!originalPath) return originalPath;
      const path = String(originalPath);
      if (!path.startsWith('assets/images/extras/characters/')) return path;
      return path + (path.includes('?') ? '&' : '?') + 'v=' + trueCharacterImageRevision;
    }

    // Season & Movie posters também podem ser atualizados mantendo o nome.
    const seasonRankImageRevision = Date.now().toString(36);
    function freshSeasonRankImageSrc(originalPath) {
      if (!originalPath) return originalPath;
      const path = String(originalPath);
      if (!path.startsWith('assets/images/extras/individual-seasons/')) return path;
      return path + (path.includes('?') ? '&' : '?') + 'v=' + seasonRankImageRevision;
    }

    // Seasons & Movies: se o título couber em 1 linha, a temporada (ao lado
    // da nota) pode usar 2. Recalcula sozinho quando a largura muda.
    const seasonTitleObserver = typeof ResizeObserver === 'function'
      ? new ResizeObserver(entries => entries.forEach(({ target }) => {
          const card = target.closest('.season-card');
          if (!card || !target.offsetHeight) return;
          const lineHeight = parseFloat(getComputedStyle(target).lineHeight);
          card.classList.toggle('season-title-one-line', target.offsetHeight < lineHeight * 1.5);
        }))
      : null;

    function observeSeasonTitles(list) {
      if (!seasonTitleObserver) return;
      list.querySelectorAll('.season-card .title-anime').forEach(title => seasonTitleObserver.observe(title));
    }

    function createAnimeCard(anime, mode, seasonColor = null, rankIndex = null) {
      if (!anime) return '';
      let remainingInfo = anime.info ? String(anime.info).trim() : '';
      if (mode === 'watching' && remainingInfo) {
        remainingInfo = remainingInfo
          .replace(/[-–:]?\s*Progress:\s*(?:\d+|-)\s*\/\s*(?:\d+|-)\s*/i, '')
          .trim();
      }
      // OVAs não aparecem no "info" do card (só na barra de progresso/
      // posterlightbox) — remove qualquer linha (separada por <br>) que
      // mencione "OVA" antes de montar o texto exibido no card.
      // Linhas de "Filme" só são escondidas quando existe alguma linha
      // de temporada junto (ex: "3 temporadas: 31 episódios" + "Filme:
      // 1h30m") — nesse caso o filme fica só no poster-lightbox. Quando
      // o item é SÓ filme (sem nenhuma linha de temporada), a linha de
      // Filme continua aparecendo no card normalmente.
      if (remainingInfo) {
        const infoLinesArr = remainingInfo
          .split(/<\/br>|<br\s*\/?>/i)
          .map(s => s.trim())
          .filter(Boolean)
          .filter(line => !/\bOVA\b/i.test(line));
        const hasSeasonLine = infoLinesArr.some(line => !/\bFilmes?\b/i.test(line));
        remainingInfo = (hasSeasonLine
          ? infoLinesArr.filter(line => !/\bFilmes?\b/i.test(line))
          : infoLinesArr
        ).slice(0, 1).join('');
        // No card só aparece a 1ª linha (o que vem antes do <br>), sem reticências.
      }
      // Plan to Watch e Incomplete: top 3 sem cor de pódio.
      const topRankClass = (mode === 'plan' || mode === 'incomplete') ? ''
        : rankIndex === 0 ? ' rank-gold'
        : rankIndex === 1 ? ' rank-silver'
        : rankIndex === 2 ? ' rank-bronze'
        : '';
      const rankClass = ' rank';
      const rankAttrs = '';

      let secondaryRankHtml = '';
      if (SUB_RANK_MODES.has(mode)) {
        const globalRank = globalRankMap[anime.id];
        if (globalRank != null) {
          secondaryRankHtml = `<span class="rank-secondary">#${globalRank}</span>`;
        }
      }
      // Seasons & Movies não mostra o aviso do Next Season Map.
      // Nos cards comuns, reúne todas as chaves do anime (id, id#2, id#3...).
      // Nos cards específicos de Announced Sequels, respeita apenas anime.nsKey.
      const nsLines = mode === 'seasonRanks'
        ? []
        : getNextSeasonMapLines(anime.id, anime.nsKey || '', mode);
      const ns = nsLines.length > 0;
      const isMulti = nsLines.length > 1;

      let stripHtml = ns ? `
            <div class="announce-strip announce-strip--meta"${isMulti ? ` data-lines='${JSON.stringify(nsLines).replace(/'/g, "&apos;")}'` : ''}>
              <div class="announce-track"><span class="announce-line">${nsLines[0]}</span></div>
            </div>` : '';
      // Upcoming Animes: o texto de "info" (ex: "Airing in January 2027") usa o
      // mesmo visual da faixa do Next Season Map (SEASON 5 IN PRODUCTION).
      if (mode === 'upcoming' && !ns && remainingInfo) {
        stripHtml = `
            <div class="announce-strip announce-strip--meta">
              <div class="announce-track"><span class="announce-line">${formatNextSeasonText(remainingInfo)}</span></div>
            </div>`;
        remainingInfo = '';
      }
      let subClass = '';
      if (mode === 'all') {
        const subCat = getSubCategory(anime.id);
        if (subCat) {
          subClass = ` sub-list sub-${subCat}`;
        }
      } else if (SUB_RANK_MODES.has(mode)) {
        subClass = ` sub-list sub-${mode}`;
      }

      const colorMode = mode === 'announced-unwatched' ? 'announced' : mode;
      const hoverColor = CATEGORY_HOVER_COLOR[colorMode] || seasonColor || null;
      const hoverStyle = hoverColor ? ` style="--item-hover-color: ${hoverColor};"` : '';
      const isLinkableMode = (mode === 'watching' || mode === 'plan' || mode === 'announced-unwatched' || mode === 'upcoming');
      // Watching Now não usa data-anime-planet-url pro clique do card em
      // si (isso mudaria a área clicável do card inteiro pra só o
      // poster-wrap, igual acontece em plan/announced-unwatched) — usa um
      // atributo próprio, só pra alimentar o botão do Anime-Planet dentro
      // do lightbox (ver showItem/renderMalScores).
      const isAnimePlanetLinkable = (mode === 'plan' || mode === 'announced-unwatched');
      const urlAttr = (isAnimePlanetLinkable && anime.url) ? ` data-anime-planet-url="${anime.url}"` : '';
      const watchNowUrlAttr = ((mode === 'watching' || mode === 'upcoming') && anime.url) ? ` data-watchnow-anime-planet-url="${anime.url}"` : '';
      const watchNowMalUrlAttr = (isLinkableMode && anime.malUrl) ? ` data-watchnow-mal-url="${anime.malUrl}"` : '';
      const crAttr = (isLinkableMode && anime.crunchyroll) ? ` data-crunchyroll-url="${anime.crunchyroll}"` : '';
      const nfAttr = (isLinkableMode && anime.netflix) ? ` data-netflix-url="${anime.netflix}"` : '';
      const navAllAttr = (mode !== 'watching' && mode !== 'plan' && mode !== 'all' && mode !== 'announced' && mode !== 'announced-unwatched' && mode !== 'trueCharacters' && mode !== 'upcoming' && mode !== 'seasonRanks') ? ` data-nav-all="1"` : '';

      const isMobileCard = window.matchMedia && window.matchMedia('(max-width: 600px)').matches;
      const normalCardThumb = (mode === 'announced' || mode === 'announced-unwatched')
        ? sequelsThumbSrc(anime.img, anime.nsKey)
        : mode === 'seasonRanks'
          ? freshSeasonRankImageSrc(anime.img)
          : anime.img;
      let cardThumbSrc = isMobileCard && mode !== 'announced' && mode !== 'announced-unwatched'
        ? (mode === 'seasonRanks' ? normalCardThumb : mobileCardSearchThumbSrc(anime.img))
        : normalCardThumb;
      if (mode === 'trueCharacters') cardThumbSrc = freshTrueCharacterImageSrc(cardThumbSrc);
      // Seasons & Movies: a nota é definida diretamente em seasonRanksData.
      // Assim, cada temporada/filme pode ter uma avaliação independente,
      // sem depender da nota salva na entrada geral do anime.
      let seasonRankRatingHtml = '';
      if (mode === 'seasonRanks' && anime.note !== undefined && anime.note !== null && anime.note !== '') {
        const parsedSeasonRankNote = Number(anime.note);
        if (Number.isFinite(parsedSeasonRankNote) && parsedSeasonRankNote >= 0 && parsedSeasonRankNote <= 10) {
          // Notas inteiras com 1 casa (9.0); as quebradas com 2 (9.90).
          const noteText = parsedSeasonRankNote.toFixed(Number.isInteger(parsedSeasonRankNote) ? 1 : 2);
          const notePct = Math.round(parsedSeasonRankNote * 10);
          seasonRankRatingHtml = `<div class="season-card-score" style="--p:${notePct}%" aria-label="Nota ${noteText} de 10">
            <span class="season-card-star" aria-hidden="true">★</span><b>${noteText}</b><em>/10</em>
            <span class="season-card-pips" aria-hidden="true"><i></i></span>
          </div>`;
        }
      }
      // Seasons & Movies: "sourceEntry" identifica de qual temporada/filme
      // do anime original essa entrada veio (ex: "2ª temporada"). Mostrado
      // como um rótulo pequeno junto com a nota, abaixo do título.
      // Observação: "escapeHtml" não está acessível neste escopo (vive
      // dentro de outras funções internas, como initPosterLightbox), então
      // aqui seguimos o mesmo padrão do resto desta função (ex: anime.title
      // logo abaixo), que também não escapa — os dados vêm de info.js, não
      // de input de usuário.
      let seasonRankTypeHtml = '';
      if (mode === 'seasonRanks' && anime.sourceEntry) {
        seasonRankTypeHtml = `<span class="season-card-kicker">${anime.sourceEntry}</span>`;
      }
      // Quantidade de episódios (ou duração, no caso de filme): vem do item de
      // mesmo "label" dentro do mal do anime de origem (info.js).
      let seasonRankEpisodesHtml = '';
      if (mode === 'seasonRanks') {
        const origin = rawAnimeData.find(item => item.id === anime.sourceAnime);
        const part = origin && (origin.mal || []).find(item => item.label === anime.sourceEntry);
        const eps = part && part.episodes;
        if (eps) {
          const epsText = typeof eps === 'number' ? `${eps} ${eps === 1 ? 'episódio' : 'episódios'}` : eps;
          seasonRankEpisodesHtml = `<span class="season-card-eps">${epsText}</span>`;
        }
      }
      const seasonRankMetaRowHtml = (seasonRankTypeHtml || seasonRankRatingHtml)
        ? `<div class="season-rank-meta-row">${seasonRankTypeHtml}${seasonRankRatingHtml}</div>`
        : '';
      const ambientInlineStyle = mode === 'trueCharacters' && cardThumbSrc
        ? ` style="background-image:url('${String(cardThumbSrc).replace(/["'<>]/g, c => ({ '"': '%22', "'": '%27', '<': '%3C', '>': '%3E' })[c])}')"`
        : '';
      const characterOriginAttr = mode === 'trueCharacters' && anime.info
        ? ` data-character-origin="${String(anime.info)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')}"`
        : '';
      let progressHtml = '';
      if (mode === 'watching') {
        const progress = parseWatchProgress(anime);
        if (progress) {
          const override = getWatchProgressOverride(anime.id);
          if (progress.indeterminate) {
            if (override !== null) {
              progress.cur = Math.max(0, override);
              progress.curLabel = String(progress.cur);
            }
            const atMin = progress.cur <= 0;
            progressHtml = `
              <div class="watch-progress watch-progress--indeterminate" style="--item-hover-color: ${hoverColor || '#2dd4bf'};">
                <button type="button" class="watch-progress-dec" data-anime-id="${anime.id}" aria-label="Voltar um episódio assistido"${atMin ? ' disabled' : ''}>-</button>
                <div class="watch-progress-track">
                  <div class="watch-progress-fill watch-progress-fill--indeterminate"></div>
                </div>
                <span class="watch-progress-label">${progress.curLabel}/-</span>
                <button type="button" class="watch-progress-inc" data-anime-id="${anime.id}" aria-label="Marcar mais um episódio assistido">+</button>
              </div>`;
          } else {
            if (override !== null) {
              progress.cur = Math.max(0, Math.min(progress.tot, override));
              progress.pct = Math.max(0, Math.min(100, (progress.cur / progress.tot) * 100));
              progress.curLabel = String(progress.cur);
            }
            const atMax = progress.cur >= progress.tot;
            const atMin = progress.cur <= 0;
            // Se o anime tiver várias temporadas (campo "seasons"), desenha uma
            // linha divisória na barra em cada ponto onde uma temporada acaba,
            // já que a barra mostra o progresso somado de todas elas.
            let seasonMarksHtml = '';
            let seasonZonesHtml = '';
            let courMarksHtml = '';
            if (Array.isArray(anime.seasons) && anime.seasons.length >= 1) {
              let acc = 0;
              const seasonTotal = anime.seasons.reduce((a, b) => a + b, 0);
              if (anime.seasons.length > 1) {
                // Alguns animes intercalam um filme canônico entre as
                // temporadas dentro do próprio array "seasons" (ex: Konosuba
                // [10,10,1,11], onde o "1" é o filme). O array opcional
                // "movieSeasons" lista (0-indexado) quais posições desse
                // array são na verdade filmes, não temporadas — assim a
                // numeração ("1ª", "2ª"...) pula esses índices e o
                // marcador/zona mostra "Filme" em vez de virar uma
                // "temporada" de 1 episódio só.
                const movieIdxSet = new Set(Array.isArray(anime.movieSeasons) ? anime.movieSeasons : []);
                let seasonNum = 0;
                const seasonLabels = anime.seasons.map((epCount, idx) => {
                  if (movieIdxSet.has(idx)) return { isMovie: true, label: (anime.movieLabels && anime.movieLabels[idx]) || 'Filme' };
                  seasonNum++;
                  return { isMovie: false, label: `${seasonNum}ª temporada` };
                });

                // Larguras visuais: temporadas normais usam o nº de
                // episódios de sempre, mas filmes usam a duração real
                // (via "movieDurations") ao invés do "1 episódio" fake —
                // assim o pedaço do filme na barra fica do tamanho real
                // dele (ex: 2h35m ≈ 7-8 "episódios" de largura).
                const { weights: visualWeights, total: visualTotal } = computeSeasonVisualWeights(anime);

                let visAcc = 0;
                seasonMarksHtml = anime.seasons.slice(0, -1).map((epCount, idx) => {
                  visAcc += visualWeights[idx];
                  const markPct = Math.max(0, Math.min(100, (visAcc / visualTotal) * 100));
                  const { isMovie, label } = seasonLabels[idx];
                  return `<span class="watch-progress-season-mark" style="left:${markPct}%;" data-tooltip="Fim ${isMovie ? 'do' : 'da'} ${label}"></span>`;
                }).join('');

                let zoneAcc = 0;
                seasonZonesHtml = anime.seasons.map((epCount, idx) => {
                  const startPct = Math.max(0, Math.min(100, (zoneAcc / visualTotal) * 100));
                  zoneAcc += visualWeights[idx];
                  const endPct = Math.max(0, Math.min(100, (zoneAcc / visualTotal) * 100));
                  const widthPct = Math.max(0, endPct - startPct);
                  const { isMovie, label } = seasonLabels[idx];
                  const epLabel = epCount === 1 ? 'episódio' : 'episódios';
                  const durStr = isMovie && anime.movieDurations ? anime.movieDurations[idx] : null;
                  const zoneTitle = isMovie
                    ? `${label}: ${durStr || `${epCount} ${epLabel}`}`
                    : `${label}: ${epCount} ${epLabel}`;
                  return `<span class="watch-progress-season-zone" style="left:${startPct}%;width:${widthPct}%;" data-tooltip="${zoneTitle}"></span>`;
                }).join('');
              }

              // Marcadores finos e discretos para "cours": quando uma
              // temporada (campo "seasons") foi exibida em dois ou mais
              // blocos separados, o campo opcional "cours" (array paralelo
              // a "seasons") descreve como dividi-la, ex: cours[1] = [13,13]
              // divide a 2ª temporada ao meio. Diferente do marcador de
              // temporada, esse não encerra a barra em uma temporada nova.
              if (Array.isArray(anime.cours)) {
                let seasonAcc = 0;
                anime.cours.forEach((courSplit, sIdx) => {
                  const seasonEpCount = anime.seasons[sIdx] || 0;
                  if (Array.isArray(courSplit) && courSplit.length > 1) {
                    let courAcc = 0;
                    courMarksHtml += courSplit.slice(0, -1).map((courEpCount, cIdx) => {
                      courAcc += courEpCount;
                      const pct = Math.max(0, Math.min(100, ((seasonAcc + courAcc) / seasonTotal) * 100));
                      return `<span class="watch-progress-cour-mark" style="left:${pct}%;" data-tooltip="Fim do ${cIdx + 1}º cour (${sIdx + 1}ª temporada)"></span>`;
                    }).join('');
                  }
                  seasonAcc += seasonEpCount;
                });
              }

              // Recalcula o preenchimento da barra (pct) usando os mesmos
              // pesos visuais das zonas acima, senão o preenchimento
              // (baseado na contagem real de episódios) ficaria
              // desalinhado com a zona do filme, que agora é mais larga.
              if (anime.seasons.length > 1) {
                progress.pct = computeVisualFillPct(anime, progress.cur);
              }
            }
            const seasonRel = getSeasonRelativeProgress(anime, progress.cur);
            const labelHtml = atMax
              ? 'COMPLETED'
              : (seasonRel
                ? `${seasonRel.withinCur}/${seasonRel.seasonTot}<span class="watch-progress-label-total">${progress.cur}/${progress.tot}</span>`
                : `${progress.curLabel}/${progress.tot}`);
            progressHtml = `
              <div class="watch-progress" style="--item-hover-color: ${hoverColor || '#2dd4bf'};">
                <button type="button" class="watch-progress-dec" data-anime-id="${anime.id}" data-tot="${progress.tot}" aria-label="Voltar um episódio assistido"${atMin ? ' disabled' : ''}>-</button>
                <div class="watch-progress-track">
                  <div class="watch-progress-fill" style="width:${progress.pct}%;"></div>
                  ${seasonZonesHtml}
                  ${courMarksHtml}
                  ${seasonMarksHtml}
                </div>
                <span class="watch-progress-label${atMax ? ' watch-progress-label--completed' : ''}">${labelHtml}</span>
                <button type="button" class="watch-progress-inc" data-anime-id="${anime.id}" data-tot="${progress.tot}" aria-label="Marcar mais um episódio assistido"${atMax ? ' disabled' : ''}>+</button>
              </div>`;
          }
        }
      }

      // Qualquer card com Next Season Map + info alterna entre os dois textos
      // a cada troca de lista (ver render()).
      const altInfoNs = !!(ns && remainingInfo);
      return `
        <li class="anime-item${subClass}${topRankClass}${altInfoNs ? ' info-ns-alt' : ''}${mode === 'seasonRanks' ? ' season-card' : ''}${ns ? ' has-next-season' : ''}" id="${anime.id}"${hoverStyle}${urlAttr}${watchNowUrlAttr}${watchNowMalUrlAttr}${crAttr}${nfAttr}${navAllAttr}${characterOriginAttr}${mode === 'watching' ? ' data-watching-now="1"' : ''}${mode === 'plan' ? ' data-plan-to-watch="1"' : ''}${mode === 'upcoming' ? ' data-upcoming="1"' : ''}${mode === 'announced-unwatched' ? ' data-rich-panel="1"' : ''}${anime.nsKey ? ` data-ns-key="${anime.nsKey}"` : ''}>
          ${mode !== 'seasonRanks' ? `<div class="anime-item-ambient" aria-hidden="true"${ambientInlineStyle}></div>
          <div class="anime-item-ambient-shade" aria-hidden="true"></div>` : ''}
          <div class="rank-wrap">
            <span class="${rankClass.trim()}" aria-hidden="true"${rankAttrs}></span>
            ${secondaryRankHtml}
          </div>
          <div class="poster-wrap">
            <img class="thumb" data-list-mode="${mode}" data-src="${cardThumbSrc}" data-poster-src="${normalCardThumb}" alt="${anime.title}" decoding="async">
            <div class="poster-fallback" aria-hidden="true"></div>
          </div>
          <div class="meta">
            ${mode === 'seasonRanks' ? `<div class="anime-item-ambient" aria-hidden="true"${ambientInlineStyle}></div>
            <div class="anime-item-ambient-shade" aria-hidden="true"></div>` : ''}
            ${mode === 'seasonRanks' ? seasonRankRatingHtml : ''}
            <div class="title-row">
              <h3 class="title-anime">${anime.title}</h3>
              ${(ns && mode !== 'seasonRanks' && mode !== 'announced' && mode !== 'announced-unwatched' && mode !== 'upcoming') ? '<span class="ns-badge" title="Tem Next Season" aria-label="Tem Next Season"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="7 6 12 11 17 6"></polyline><polyline points="7 13 12 18 17 13"></polyline></svg></span>' : ''}
              ${mode !== 'seasonRanks' ? seasonRankRatingHtml : ''}
            </div>
            ${mode === 'seasonRanks' ? `<div class="season-card-line">${seasonRankTypeHtml}${seasonRankEpisodesHtml}</div>` : ''}

            ${remainingInfo && mode !== 'seasonRanks' ? `<div class="info-row">
              <p class="info">${remainingInfo}</p>
            </div>` : ''}
            ${stripHtml}
            ${progressHtml}
          </div>
        </li>
      `;
    }

    // ── True Characters → preview do card correspondente no All Anime ──
    const trueCharacterAnimePreview = document.createElement('aside');
    trueCharacterAnimePreview.className = 'true-character-anime-preview';
    trueCharacterAnimePreview.setAttribute('aria-hidden', 'true');
    document.body.appendChild(trueCharacterAnimePreview);

    let activeTrueCharacterPreviewCard = null;

    function normalizeAnimeLookupTitle(value) {
      return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/\b(?:season|part)\s+\d+\b/g, ' ')
        .replace(/\(\s*\d{4}\s*\)/g, ' ')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    }

    function findAllAnimeForCharacter(originTitle) {
      const wanted = normalizeAnimeLookupTitle(originTitle);
      if (!wanted) return null;

      const available = animeData.filter(anime => !planIds.has(anime.id));
      return available.find(anime => normalizeAnimeLookupTitle(anime.title) === wanted)
        || available.find(anime => {
          const title = normalizeAnimeLookupTitle(anime.title);
          return title.startsWith(wanted + ' ') || wanted.startsWith(title + ' ');
        })
        || null;
    }

    function positionTrueCharacterPreview(sourceCard) {
      const cardRect = sourceCard.getBoundingClientRect();
      // A prévia substitui visualmente o card clicado. Assim ela fica
      // associada ao personagem sem criar espaços vazios na grade.
      trueCharacterAnimePreview.style.width = Math.round(cardRect.width) + 'px';
      trueCharacterAnimePreview.style.setProperty('--true-character-preview-height', Math.round(cardRect.height) + 'px');
      trueCharacterAnimePreview.style.left = Math.round(cardRect.left) + 'px';
      trueCharacterAnimePreview.style.top = Math.round(cardRect.top) + 'px';
    }

    function showTrueCharacterAnimePreview(sourceCard) {
      if (currentCategory !== 'trueCharacters') return;

      const anime = findAllAnimeForCharacter(sourceCard.dataset.characterOrigin);
      if (!anime) return;

      // True Characters abre a obra de origem no posterlightbox normal
      // do site. Isso preserva o clique, mas elimina a prévia flutuante
      // que competia visualmente com a própria grade.
      const rankIndex = Math.max(0, (globalRankMap[anime.id] || 1) - 1);
      const holder = document.createElement('ol');
      holder.className = 'ranking mode-true-characters category-all';
      holder.innerHTML = createAnimeCard(anime, 'all', null, rankIndex);
      const originItem = holder.querySelector('li.anime-item');
      if (originItem && typeof window.__openPosterLightboxForAnime === 'function') {
        originItem.dataset.lightboxRank = String(rankIndex + 1);
        window.__openPosterLightboxForAnime(originItem);
      }
      return;

      const cardMarkup = createAnimeCard(anime, 'all', null, rankIndex);
      trueCharacterAnimePreview.innerHTML = `
        <ol class="ranking mode-true-characters category-all" style="counter-reset:item ${rankIndex}">
          ${cardMarkup}
        </ol>`;

      const previewCard = trueCharacterAnimePreview.querySelector('li.anime-item');
      const previewImage = trueCharacterAnimePreview.querySelector('img.thumb');
      if (previewCard) {
        previewCard.removeAttribute('id');
        previewCard.removeAttribute('data-nav-all');
      }
      if (previewImage) {
        const previewWrap = previewImage.closest('.poster-wrap');
        if (previewWrap) startLoadingPoster(previewWrap, true);
      }

      if (activeTrueCharacterPreviewCard && activeTrueCharacterPreviewCard !== sourceCard) {
        activeTrueCharacterPreviewCard.setAttribute('aria-expanded', 'false');
      }
      activeTrueCharacterPreviewCard = sourceCard;
      sourceCard.setAttribute('aria-expanded', 'true');
      trueCharacterAnimePreview.classList.add('is-visible');
      trueCharacterAnimePreview.setAttribute('aria-hidden', 'false');
      requestAnimationFrame(() => positionTrueCharacterPreview(sourceCard));
    }

    function hideTrueCharacterAnimePreview() {
      if (activeTrueCharacterPreviewCard) {
        activeTrueCharacterPreviewCard.setAttribute('aria-expanded', 'false');
      }
      activeTrueCharacterPreviewCard = null;
      trueCharacterAnimePreview.classList.remove('is-visible');
      trueCharacterAnimePreview.setAttribute('aria-hidden', 'true');
    }

    // Peak Episodes: clicar no nome do anime abre o posterlightbox da obra
    // (mesmo comportamento do nome da obra no True Characters).
    function findAnimeForFavEpisode(ep) {
      if (!ep) return null;
      const id = ep.animeId || ep.id;
      const byTitle = (list, t) => {
        const wanted = normalizeAnimeLookupTitle(t);
        return wanted ? list.find(a => normalizeAnimeLookupTitle(a.title) === wanted) : null;
      };
      return animeData.find(a => a.id === id)
        || (typeof planToWatchData !== 'undefined' && planToWatchData.find(a => a.id === id))
        || findAllAnimeForCharacter(ep.episodeLabel)
        || byTitle(animeData, ep.episodeLabel)
        || (typeof planToWatchData !== 'undefined' && byTitle(planToWatchData, ep.episodeLabel))
        || findAllAnimeForCharacter(ep.anime)
        || byTitle(animeData, ep.anime)
        || null;
    }

    document.addEventListener('click', event => {
      const nameEl = event.target.closest('.fav-ep-card .fav-ep-anime-name');
      if (!nameEl) return;
      const selection = window.getSelection();
      if (selection && selection.toString().length > 0) return;
      const card = nameEl.closest('.fav-ep-card');
      const idx = parseInt(card && card.getAttribute('data-fav-ep-index'), 10);
      const ep = (typeof favoriteEpisodesData !== 'undefined' && !isNaN(idx)) ? favoriteEpisodesData[idx] : null;
      const anime = findAnimeForFavEpisode(ep);
      if (!anime || typeof window.__openPosterLightboxForAnime !== 'function') return;
      event.preventDefault();
      event.stopPropagation();
      const rankIndex = Math.max(0, (globalRankMap[anime.id] || 1) - 1);
      const holder = document.createElement('ol');
      holder.className = 'ranking mode-true-characters category-all';
      holder.innerHTML = createAnimeCard(anime, 'all', null, rankIndex);
      const originItem = holder.querySelector('li.anime-item');
      if (originItem) {
        originItem.dataset.lightboxRank = String(rankIndex + 1);
        window.__openPosterLightboxForAnime(originItem);
      }
    });

    document.addEventListener('click', event => {
      // Mobile: tocar apenas na imagem do True Character a amplia em
      // tela cheia. O texto da obra continua reservado ao lightbox.
      const characterPoster = event.target.closest('ol.category-trueCharacters li.anime-item[data-character-origin] .poster-wrap');
      if (characterPoster && window.matchMedia('(max-width: 760px)').matches) {
        const image = characterPoster.querySelector('img.thumb');
        const src = image && (image.currentSrc || image.src || image.dataset.posterSrc || image.dataset.src);
        if (src && typeof window.__openPosterImageZoom === 'function') {
          event.preventDefault();
          event.stopPropagation();
          window.__openPosterImageZoom(src, image.alt || '', true);
          return;
        }
      }

      // No True Characters, só o nome da obra de origem abre o
      // posterlightbox. O restante do card fica apenas informativo.
      const originName = event.target.closest('ol.category-trueCharacters li.anime-item[data-character-origin] .info-row .info');
      if (originName) {
        const card = originName.closest('li.anime-item[data-character-origin]');
        if (card) showTrueCharacterAnimePreview(card);
        return;
      }
      if (activeTrueCharacterPreviewCard) hideTrueCharacterAnimePreview();
    });

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && activeTrueCharacterPreviewCard) {
        hideTrueCharacterAnimePreview();
      }
    });

    window.addEventListener('scroll', hideTrueCharacterAnimePreview, { passive: true });
    // A página pode rolar pela janela ou por um contêiner interno.
    // O capture detecta ambos; wheel/touchmove fecham imediatamente,
    // antes mesmo de o navegador aplicar o deslocamento visual.
    document.addEventListener('scroll', hideTrueCharacterAnimePreview, { passive: true, capture: true });
    document.addEventListener('wheel', hideTrueCharacterAnimePreview, { passive: true, capture: true });
    document.addEventListener('touchmove', hideTrueCharacterAnimePreview, { passive: true, capture: true });
    window.addEventListener('resize', hideTrueCharacterAnimePreview, { passive: true });

    function updatePageTexts() {
      const calendarBtn = document.getElementById('calendarBtn');
      const randomPlanBtn = document.getElementById('randomPlanBtn');
      if (calendarBtn) {
        // O calendário permanece no header do Watching Now em todas as
        // telas, inclusive no mobile.
        calendarBtn.hidden = currentCategory !== 'watching';
      }
      if (randomPlanBtn) randomPlanBtn.hidden = currentCategory !== 'plan';
      document.body.classList.toggle('mobile-watching-mode', currentCategory === 'watching');

      if (currentCategory === 'all') pageTitle.innerText = "ranking of all the anime I've watched";
      else if (currentCategory === 'romance') pageTitle.innerText = "romance anime ranking";
      else if (currentCategory === 'isekai') pageTitle.innerText = "isekai/reincarnation anime ranking";
      else if (currentCategory === 'incomplete') pageTitle.innerText = "anime that i have to finish watching";
      else if (currentCategory === 'plan') pageTitle.innerText = "animes i want to watch";
      else if (currentCategory === 'watching') pageTitle.innerText = "anime i'm watching right now";
      else if (currentCategory === 'sports') pageTitle.innerText = "sports anime ranking";
      else if (currentCategory === 'mecha') pageTitle.innerText = "mecha/cyberpunk anime ranking";
      else if (currentCategory === 'announced') pageTitle.innerText = "announced sequels and new anime coming soon";
      else if (currentCategory === 'upcoming') pageTitle.innerText = "new animes coming in the future";
      else if (currentCategory === 'favEpisodes') pageTitle.innerText = "episodes that are absolute cinema for me";
      else if (currentCategory === 'trueCharacters') pageTitle.innerText = "characters that are absolutely peak";
      else if (currentCategory === 'seasonRanks') pageTitle.innerText = "anime seasons & movies ranking";

      // Título da lista no mesmo estilo dos cabeçalhos de temporada ("FALL SEASON 2026"):
      // nome em maiúsculas na cor da categoria + contador (N ANIMES) logo abaixo.
      // O contador usa os mesmos dados do render (inclui o filtro de ano).
      {
        const titleText = pageTitle.textContent;
        const titleMode = currentCategory === 'upcoming' ? 'announced' : currentCategory;
        const titleNouns = {
          favEpisodes: ['EPISODE', 'EPISODES'],
          trueCharacters: ['CHARACTER', 'CHARACTERS'],
          seasonRanks: ['ENTRY', 'ENTRIES']
        };
        const [nounOne, nounMany] = titleNouns[titleMode] || ['ANIME', 'ANIMES'];
        const titleTotal = (titleMode === 'announced' ? countAnnouncedCards(getRenderData(titleMode)) : getRenderData(titleMode).length)
          + (titleMode === 'announced' ? upcomingAnimeData.length : 0);
        const titleTextEl = document.createElement('span');
        titleTextEl.className = 'list-title-text';
        titleTextEl.textContent = titleText;
        const titleCountEl = document.createElement('span');
        titleCountEl.className = 'list-title-count';
        titleCountEl.textContent = titleTotal + ' ' + (titleTotal === 1 ? nounOne : nounMany);
        pageTitle.textContent = '';
        pageTitle.append(titleTextEl, titleCountEl);
        pageTitle.classList.add('list-title');
        // Listas com a barra de anos já mostram o total nela ("18 ANIMES"):
        // o CSS esconde o contador do título nesses casos (só no desktop).
        pageTitle.classList.toggle('list-title--year-bar',
          (YEAR_FILTER_MODES.has(titleMode) && getYearList(titleMode).length > 0)
          || (titleMode === 'announced' && getAnnouncedPeriodList().length > 0));
        pageTitle.style.setProperty('--list-title-color', CATEGORY_HOVER_COLOR[titleMode] || '#e2e8f0');
      }
    }

    function selectDrawerItem(mode) {
      drawerItems.forEach(item => item.classList.toggle('selected', item.getAttribute('data-mode') === mode));
    }

    function updateMobileBottomNav() {
      if (!mobileBottomNavButtons.length) return;
      const planCalendarButton = document.getElementById('mobilePlanCalendarBtn');

      if (planCalendarButton) {
        const planIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 21 12 16.5 5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16Z"></path></svg>';
        // O quinto botão é sempre Plan to Watch; o calendário fica no header.
        planCalendarButton.removeAttribute('data-mobile-action');
        planCalendarButton.setAttribute('data-mobile-mode', 'plan');
        planCalendarButton.style.setProperty('--nav-color', '#f59e0b');
        planCalendarButton.setAttribute('aria-label', 'Abrir Plan to Watch');
        if (planCalendarButton.dataset.iconSet !== '1') {
          planCalendarButton.innerHTML = planIcon;
          planCalendarButton.dataset.iconSet = '1';
        }
        planCalendarButton.classList.remove('active');
      }

      const activePanel = document.querySelector('#categoryDrawer .drawer-panel.active');
      const activeTab = activePanel ? activePanel.getAttribute('data-panel') : '';
      let sideActiveButton = null;

      mobileBottomNavButtons.forEach(button => {
        const mode = button.getAttribute('data-mobile-mode');
        const action = button.getAttribute('data-mobile-action');
        const active = mode
          ? (!isDrawerOpen && mode === currentCategory)
          : action === 'search'
            ? (isDrawerOpen && activeTab === 'search')
            : action === 'menu'
              ? (isDrawerOpen && activeTab !== 'search')
              : action === 'calendar'
                ? (!isDrawerOpen && currentCategory === 'watching' && calendarMode)
              : false;

        button.classList.toggle('active', active);
        if (active) button.setAttribute('aria-current', mode ? 'page' : 'true');
        else button.removeAttribute('aria-current');
        if (action === 'menu') button.setAttribute('aria-expanded', isDrawerOpen && activeTab !== 'search' ? 'true' : 'false');
        if (active && action !== 'menu') sideActiveButton = button;
      });

      // O dock acompanha a cor da categoria atual também nas listas
      // abertas pelo drawer, que não têm um atalho lateral próprio.
      if (mobileBottomNavEl) {
        const categoryItem = drawerItems.find(item => item.getAttribute('data-mode') === currentCategory);
        const accent = sideActiveButton
          ? (sideActiveButton.style.getPropertyValue('--nav-color').trim() || '#e2e8f0')
          : !isDrawerOpen
            ? (categoryItem?.style.getPropertyValue('--cat-color').trim() || CATEGORY_HOVER_COLOR[currentCategory] || '#e2e8f0')
            : '';
        const hasAccent = !!accent;
        mobileBottomNavEl.classList.toggle('has-side-active', hasAccent);
        if (hasAccent) mobileBottomNavEl.style.setProperty('--mobile-nav-accent', accent);
        else mobileBottomNavEl.style.removeProperty('--mobile-nav-accent');
        // Cor final do dock (6% do accent sobre #0b0b0b) usada no fundo e no theme-color
        let dockColor = '#0b0b0b';
        if (hasAccent && /^#/.test(accent)) {
          const a = hexToRgb(accent), base = 11, k = 0.0;
          const mix = v => Math.round(v * k + base * (1 - k));
          dockColor = '#' + [mix(a.r), mix(a.g), mix(a.b)]
            .map(v => v.toString(16).padStart(2, '0')).join('');
        }
        mobileBottomNavEl.style.setProperty('--dock-bg', dockColor);
        document.documentElement.style.setProperty('--dock-bg', dockColor);
        let themeMeta = document.querySelector('meta[name="theme-color"]');
        if (!themeMeta) {
          themeMeta = document.createElement('meta');
          themeMeta.name = 'theme-color';
          document.head.appendChild(themeMeta);
        }
        themeMeta.content = dockColor;
      }
    }

    function hexToRgb(hex) {
      const clean = hex.trim().replace('#', '');
      const full = clean.length === 3
        ? clean.split('').map(c => c + c).join('')
        : clean;
      const num = parseInt(full, 16);
      return {
        r: (num >> 16) & 255,
        g: (num >> 8) & 255,
        b: num & 255
      };
    }

    function updateGlowColor(mode) {
      const item = drawerItems.find(el => el.getAttribute('data-mode') === mode);
      const rawColor = item ? item.style.getPropertyValue('--cat-color').trim() : '';
      const color = rawColor || '#e2e8f0';

      try {
        const { r, g, b } = hexToRgb(color);
        const root = document.documentElement.style;

        // Cor pura (sem mistura) da categoria atual, usada em detalhes pontuais da UI
        // que devem acompanhar a lista ativa.
        root.setProperty('--current-cat-color', color);

        // Glow sutil sobre a base clara (bem menos opaco que no tema escuro original)
        // Glow visível sobre a base preta — as "partes coloridas" da categoria
        root.setProperty('--glow-1', `rgba(${r}, ${g}, ${b}, 0.38)`);
        root.setProperty('--glow-2', `rgba(${r}, ${g}, ${b}, 0.24)`);
        root.setProperty('--glow-3', `rgba(${r}, ${g}, ${b}, 0.16)`);

        // Glow mais forte, só para o drawer lateral (mantém o visual escuro original)
        root.setProperty('--drawer-glow-1', `rgba(${r}, ${g}, ${b}, 0.5)`);
        root.setProperty('--drawer-glow-2', `rgba(${r}, ${g}, ${b}, 0.3)`);
        root.setProperty('--drawer-glow-3', `rgba(${r}, ${g}, ${b}, 0.22)`);

        // Base quase preta, levemente tingida pela cor da categoria
        const mixWithBlack = (channel) => Math.round(channel * 0.17);
        const pr = mixWithBlack(r), pg = mixWithBlack(g), pb = mixWithBlack(b);
        root.setProperty('--page-base', `rgb(${pr}, ${pg}, ${pb})`);

        const mr = Math.round(r * 0.5 + 156 * 0.5);
        const mg = Math.round(g * 0.5 + 163 * 0.5);
        const mb = Math.round(b * 0.5 + 175 * 0.5);
        root.setProperty('--glow-accent', `rgb(${mr}, ${mg}, ${mb})`);
      } catch (e) {}
    }

    function updateFilterButtonText() {
      const selected = drawerItems.find(item => item.getAttribute('data-mode') === currentCategory);
      if (selected && filterBtnText) {
        filterBtnText.innerText = selected.querySelector('.label')?.innerText?.trim() || '';
      } else if (filterBtnText) {
        filterBtnText.innerText = 'All Anime';
      }
    }

    let drawerFrame = 0;
    let drawerUsesScrollLock = false;

    // ── Tabs do drawer único "You Decided That" (Ranks / Lists / Search) ──
    const drawerTabs = Array.from(document.querySelectorAll('.drawer-tab'));
    const drawerPanels = Array.from(document.querySelectorAll('.drawer-panel'));
    const drawerTitleEl = document.getElementById('drawerTitleEl');

    const DRAWER_TAB_TITLES = {
      ranks: "私のランキング",
      search: 'リサーチはここから始まります',
      lists: '自分用のリスト',
    };

    // Os ícones do header (filtro, busca) controlam o MESMO
    // drawer agora — este mapa decide qual ícone fica "aceso" conforme a
    // aba ativa dentro dele.
    const HEADER_TRIGGER_BY_TAB = {
      ranks: filterBtnEl,
      lists: filterBtnEl,
      search: searchTriggerBtnEl
    };

    function updateHeaderTriggerButtons(target) {
      [filterBtnEl, searchTriggerBtnEl].forEach(btn => {
        if (!btn) return;
        btn.classList.remove('active');
        btn.setAttribute('aria-expanded', 'false');
      });
      if (!isDrawerOpen) return;
      const btn = HEADER_TRIGGER_BY_TAB[target];
      if (btn) {
        btn.classList.add('active');
        btn.setAttribute('aria-expanded', 'true');
      }
    }

    // ── Drawer expandido (desktop): botão que alterna entre o drawer
    // normal e a tela inteira com Ranks, Search e Lists lado a lado. ──
    const DRAWER_EXPANDED_KEY = 'myanimerank_drawerExpanded';
    const drawerExpandBtn = document.getElementById('drawerExpandBtn');

    function setDrawerExpanded(expanded, persist) {
      if (!drawer) return;
      drawer.classList.toggle('expanded', !!expanded);
      if (drawerExpandBtn) {
        drawerExpandBtn.setAttribute('aria-pressed', expanded ? 'true' : 'false');
        drawerExpandBtn.setAttribute('aria-label', expanded ? 'Recolher' : 'Expandir');
        drawerExpandBtn.setAttribute('data-tooltip', expanded ? 'Collapse' : 'Expand');
      }
      if (expanded) { try { initSearchMarquee(); } catch (e) {} }
      if (persist) {
        try { localStorage.setItem(DRAWER_EXPANDED_KEY, expanded ? '1' : '0'); } catch (e) {}
      }
    }

    if (drawerExpandBtn) {
      drawerExpandBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setDrawerExpanded(!drawer.classList.contains('expanded'), true);
      });
    }


    try {
      // Padrão: expandido no desktop. Se o usuário já escolheu recolher
      // (valor '0' salvo), essa escolha é respeitada.
      const savedExpanded = localStorage.getItem(DRAWER_EXPANDED_KEY);
      const isDesktopDrawer = window.matchMedia('(min-width: 1024px)').matches;
      // Desktop: o drawer fica sempre expandido (botão de recolher removido).
      if (isDesktopDrawer || savedExpanded === '1') setDrawerExpanded(true, false);
      window.matchMedia('(min-width: 1024px)').addEventListener('change', (ev) => {
        if (ev.matches) setDrawerExpanded(true, false);
      });
    } catch (e) {
      if (window.matchMedia('(min-width: 1024px)').matches) setDrawerExpanded(true, false);
    }

    const drawerActiveInit = drawerTabs.find(t => t.classList.contains('active'));
    if (drawer) drawer.setAttribute('data-active-tab', drawerActiveInit ? drawerActiveInit.getAttribute('data-tab') : 'ranks');

    function switchDrawerTab(target, opts) {
      if (target === 'search' || (drawer && drawer.classList.contains('expanded'))) {
        // No mobile a montagem do carrossel espera a animação terminar.
        if (window.matchMedia && window.matchMedia('(max-width: 760px)').matches) {
          setTimeout(() => { try { initSearchMarquee(); } catch (e) {} }, 300);
        } else initSearchMarquee();
      }
      const tab = drawerTabs.find(t => t.getAttribute('data-tab') === target);
      if (!tab) return;
      // Define a ordem das colunas no modo expandido (desktop).
      if (drawer) drawer.setAttribute('data-active-tab', target);
      // Por padrão, trocar de aba foca o campo de busca (quando a aba for
      // "search"). Mas quando isso é chamado internamente pela restauração
      // de estado salvo (reload da página), NÃO queremos roubar o foco
      // sozinho — foi isso que fazia o cursor de digitação da busca
      // "piscar"/aparecer sem o usuário ter clicado em nada. Passe
      // { focus: false } nesses casos.
      const shouldFocus = !opts || opts.focus !== false;
      drawerTabs.forEach(t => {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      drawerPanels.forEach(p => p.classList.toggle('active', p.getAttribute('data-panel') === target));
      if (drawerTitleEl && DRAWER_TAB_TITLES[target]) {
        drawerTitleEl.textContent = DRAWER_TAB_TITLES[target];
      }
      updateHeaderTriggerButtons(target);
      updateMobileBottomNav();
      // Garante que a aba recém-ativada fique totalmente visível, mesmo
      // se a barra de abas estiver rolada.
      const isMobileDrawer = window.matchMedia && window.matchMedia('(max-width: 760px)').matches;
      tab.scrollIntoView({ behavior: isMobileDrawer ? 'auto' : 'smooth', block: 'nearest', inline: 'nearest' });
      // Efeito colateral da aba de busca, que agora vive dentro deste
      // mesmo drawer (exposto via window.__ pela sua própria
      // inicialização, chamada mais abaixo no script).
      if (target === 'search' && shouldFocus && window.__onSearchTabActive) window.__onSearchTabActive();
      saveDrawerStateSoon();
    }

    drawerTabs.forEach(t => {
      const active = t.getAttribute('data-tab') === 'ranks';
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    drawerPanels.forEach(p => p.classList.toggle('active', p.getAttribute('data-panel') === 'ranks'));

    function openDrawer(tab, opts) {
      if (!drawer || !backdrop) return;
      if (drawerFrame) cancelAnimationFrame(drawerFrame);
      // Novo sorteio da prévia a cada abertura do drawer.
      if (!isDrawerOpen && window.__resetSearchPreviewShuffle) window.__resetSearchPreviewShuffle();
      isDrawerOpen = true;
      if (tab) {
        switchDrawerTab(tab, opts);
      } else {
        const activeTab = drawerTabs.find(t => t.classList.contains('active'));
        updateHeaderTriggerButtons(activeTab ? activeTab.getAttribute('data-tab') : 'ranks');
      }
      drawer.setAttribute('aria-hidden', 'false');
      // Fixar o body no mobile dispara um reflow grande antes da animação.
      // O backdrop já bloqueia a interação/rolagem do conteúdo de trás.
      drawerUsesScrollLock = !(window.matchMedia && window.matchMedia('(max-width: 760px)').matches);
      if (drawerUsesScrollLock) lockBodyScroll();

      drawerFrame = requestAnimationFrame(() => {
        drawer.classList.add('show');
        backdrop.classList.add('show');
        updateMobileBottomNav();
        drawerFrame = 0;
      });

      saveDrawerStateSoon();
    }

    // ── Prévia dos pôsteres da lista sob o mouse (só expandido + desktop) ──
    // Comando de barra equivalente a cada lista (mostrado apagado na
    // barra de pesquisa enquanto a prévia da lista está na tela).
    const HOVER_PREVIEW_COMMANDS = {
      all: '/ranking', romance: '/romance', isekai: '/isekai', sports: '/sport',
      mecha: '/mecha', watching: '/watching', plan: '/planwatch',
      incomplete: '/incomplete', announced: '/announced', upcoming: '/upcoming',
      favEpisodes: '/episodes', trueCharacters: '/characters'
    };
    let hoverPreviewEl = null;
    let hoverPreviewMode = '';
    let hoverPreviewTimer = 0;

    function canShowHoverPreview() {
      return drawer && drawer.classList.contains('expanded')
        && window.matchMedia('(min-width: 1024px)').matches;
    }

    function getHoverPreviewEl() {
      if (hoverPreviewEl) return hoverPreviewEl;
      const stage = drawer && drawer.querySelector('.search-stage');
      if (!stage) return null;
      hoverPreviewEl = document.createElement('div');
      hoverPreviewEl.className = 'search-hover-preview';
      // Antes dos resultados/lista de comandos, que ficam por cima dela.
      const resultsEl = stage.querySelector('.search-drawer-results');
      stage.insertBefore(hoverPreviewEl, resultsEl || null);
      return hoverPreviewEl;
    }

    let hoverPreviewHideTimer = 0;
    function cancelHoverPreviewHide() { clearTimeout(hoverPreviewHideTimer); }
    // Esconde com uma folga: dá tempo de o mouse cruzar a coluna do meio
    // e chegar nos cards da prévia sem ela sumir. Também cancela uma
    // troca de prévia ainda pendente (passou rápido por cima de outro item).
    function scheduleHoverPreviewHide(delay) {
      clearTimeout(hoverPreviewTimer);
      clearTimeout(hoverPreviewHideTimer);
      hoverPreviewHideTimer = setTimeout(hideHoverPreview, delay == null ? 420 : delay);
    }

    function hideHoverPreview() {
      clearTimeout(hoverPreviewTimer);
      clearTimeout(hoverPreviewHideTimer);
      hoverPreviewMode = '';
      if (hoverPreviewEl) hoverPreviewEl.classList.remove('is-on');
      if (drawer) drawer.classList.remove('is-hover-previewing');
      if (typeof window.__setSearchPreviewGhost === 'function') window.__setSearchPreviewGhost('');
    }

    function showHoverPreview(mode) {
      // Seasons & Movies navega normalmente pelo drawer e pelo comando /seasons,
      // mas não exibe a prévia de cards no palco do Search ao passar o mouse.
      if (mode === 'seasonRanks') { hideHoverPreview(); return; }
      if (!mode || !canShowHoverPreview()) { hideHoverPreview(); return; }
      cancelHoverPreviewHide();
      if (mode === hoverPreviewMode) return;
      clearTimeout(hoverPreviewTimer);
      hoverPreviewTimer = setTimeout(() => {
        const el = getHoverPreviewEl();
        if (!el || !canShowHoverPreview()) return;
        if (typeof window.__buildSearchPreview !== 'function') return;
        const count = window.__buildSearchPreview(mode, el, (mode === 'trueCharacters' || mode === 'announced') ? 12 : 9);
        if (!count) { hideHoverPreview(); return; }
        hoverPreviewMode = mode;
        el.classList.add('is-on');
        drawer.classList.add('is-hover-previewing');
        if (typeof window.__setSearchPreviewGhost === 'function') {
          window.__setSearchPreviewGhost(HOVER_PREVIEW_COMMANDS[mode] || '');
        }
      }, 90);
    }

    function setDrawerHoverGlow(item) {
      if (!drawer) return;
      if (!item) {
        ['1','2','3'].forEach(n => drawer.style.removeProperty('--drawer-glow-' + n));
        drawer.style.removeProperty('--glow-accent');
        hideHoverPreview();
        return;
      }
      showHoverPreview(item.getAttribute('data-mode'));
      const color = item.style.getPropertyValue('--cat-color') || getComputedStyle(item).getPropertyValue('--cat-color');
      if (!color || !color.trim()) return;
      const { r, g, b } = hexToRgb(color);
      drawer.style.setProperty('--drawer-glow-1', `rgba(${r}, ${g}, ${b}, 0.5)`);
      drawer.style.setProperty('--drawer-glow-2', `rgba(${r}, ${g}, ${b}, 0.3)`);
      drawer.style.setProperty('--drawer-glow-3', `rgba(${r}, ${g}, ${b}, 0.22)`);
      // Bolinha e nome do cabeçalho acompanham a cor da lista em hover
      // (mesma mistura usada em updateGlowColor).
      drawer.style.setProperty('--glow-accent', `rgb(${Math.round(r * 0.5 + 78)}, ${Math.round(g * 0.5 + 81.5)}, ${Math.round(b * 0.5 + 87.5)})`);
    }

    function closeDrawer(skipScrollRestore) {
      if (!drawer || !backdrop) return;
      setDrawerHoverGlow(null);
      hideHoverPreview();
      if (drawerFrame) cancelAnimationFrame(drawerFrame);
      isDrawerOpen = false;
      drawer.classList.remove('show');
      backdrop.classList.remove('show');
      drawer.setAttribute('aria-hidden', 'true');
      updateHeaderTriggerButtons(null);
      updateMobileBottomNav();
      if (drawerUsesScrollLock) unlockBodyScroll(skipScrollRestore);
      drawerUsesScrollLock = false;
      if (window.__cancelPendingSearchFocus) window.__cancelPendingSearchFocus();
      const input = document.getElementById('searchDrawerInput');
      if (input) input.blur();
      saveDrawerStateSoon();

      // Se o drawer foi aberto pelo botão de busca do posterlightbox e o
      // usuário saiu sem escolher um resultado, volta pro posterlightbox.
      const posterReturn = window.__posterReturnAfterSearch;
      window.__posterReturnAfterSearch = null;
      if (posterReturn && typeof window.__reopenPosterAfterSearch === 'function') {
        window.__reopenPosterAfterSearch(posterReturn);
      }
    }

    // ── Salvamento/restauração do estado do drawer (aberto/fechado, aba
    // ativa e texto de busca). Guardado em local + sessionStorage (mesmo
    // padrão do scroll) pra sobreviver a um reload/atualização do site: se
    // o usuário estava com o drawer aberto numa aba, ele reabre do mesmo
    // jeito depois que a página recarrega. ──
    const DRAWER_STATE_KEY = 'myanimerank_drawerState';

    // Grava o estado (localStorage síncrono) só depois da animação do drawer,
    // para não roubar tempo do frame de abertura/fechamento.
    let __drawerSaveTimer = 0;
    function saveDrawerStateSoon() {
      clearTimeout(__drawerSaveTimer);
      __drawerSaveTimer = setTimeout(saveDrawerStateNow, 450);
    }

    function saveDrawerStateNow() {
      try {
        const activePanel = drawerPanels.find(p => p.classList.contains('active'));
        const tabName = activePanel ? activePanel.getAttribute('data-panel') : 'ranks';
        const searchInputEl = document.getElementById('searchDrawerInput');
        const state = {
          open: isDrawerOpen,
          tab: tabName,
          query: searchInputEl ? searchInputEl.value : ''
        };
        const json = JSON.stringify(state);
        localStorage.setItem(DRAWER_STATE_KEY, json);
        sessionStorage.setItem(DRAWER_STATE_KEY, json);
      } catch (e) {}
    }

    // O drawer NÃO reabre mais ao recarregar/reabrir o site: ele sempre
    // começa fechado. Só limpamos qualquer estado antigo salvo.
    // Exceção: num RELOAD (F5 / live reload ao editar o site) o drawer
    // reabre na mesma aba e com a mesma busca, pra você não perder o lugar.
    function restoreDrawerState() {
      let st = null;
      try {
        const raw = sessionStorage.getItem(DRAWER_STATE_KEY);
        localStorage.removeItem(DRAWER_STATE_KEY);
        sessionStorage.removeItem(DRAWER_STATE_KEY);
        if (raw && isReloadNavigation()) st = JSON.parse(raw);
      } catch (e) {}
      if (!st || !st.open) return;
      // Espera a restauração de scroll da lista terminar antes de abrir
      // (no desktop o drawer trava o body na posição atual).
      setTimeout(() => {
        try {
          openDrawer(st.tab || MODE_TAB[currentCategory] || 'ranks', { focus: false });
          const input = document.getElementById('searchDrawerInput');
          if (input && st.query) {
            input.value = st.query;
            input.dispatchEvent(new Event('input', { bubbles: true }));
          }
        } catch (e) {}
      }, 150);
    }

    // Mapa de qual aba do drawer ("ranks" ou "lists") contém cada
    // modo/categoria — usado para abrir o drawer sempre na aba certa
    // pra lista que está sendo exibida no momento, em vez de reabrir
    // simplesmente a última aba que ficou marcada como "active" no DOM
    // (o que fazia, por ex., a Watching Now abrir o drawer em "Ranks").
    const MODE_TAB = {
      all: 'ranks', romance: 'ranks', isekai: 'ranks', sports: 'ranks', mecha: 'ranks',
      watching: 'lists', plan: 'lists', incomplete: 'lists', announced: 'lists', upcoming: 'lists',
      favEpisodes: 'lists', trueCharacters: 'lists', seasonRanks: 'ranks'
    };

    function createDrawerController() {
      if (drawer) {
        drawer.addEventListener('mouseover', (e) => {
          const item = e.target.closest && e.target.closest('.drawer-item:not([disabled])');
          if (item && drawer.contains(item)) setDrawerHoverGlow(item);
        });
        drawer.addEventListener('mouseout', (e) => {
          const from = e.target.closest && e.target.closest('.drawer-item');
          if (!from) return;
          const to = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.drawer-item:not([disabled])');
          if (to && drawer.contains(to)) return;
          setDrawerHoverGlow(null);
        });
        drawer.addEventListener('click', (e) => {
          if (e.target.closest && e.target.closest('.drawer-item')) setTimeout(() => { setDrawerHoverGlow(null); hideHoverPreview(); }, 0);
        });
      }
      filterBtnEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isDrawerOpen) {
          closeDrawer();
        } else {
          openDrawer(MODE_TAB[currentCategory] || 'ranks');
        }
      });

      closeBtn.addEventListener('click', () => closeDrawer());
      backdrop.addEventListener('click', () => closeDrawer());

      if (resetBtnEl) {
        resetBtnEl.addEventListener('click', () => {
          const changed = currentCategory !== 'all';
          if (!changed) return;
          window.__posterReturnAfterSearch = null;

          currentCategory = 'all';

          try {
            const kS = 'myanimerank_scrollY_' + currentCategory;
            const kE = 'myanimerank_expanded_' + currentCategory;
            localStorage.removeItem(kS);
            sessionStorage.removeItem(kS);
            localStorage.removeItem(kE);
            sessionStorage.removeItem(kE);
          } catch(e) {}

          if (isDrawerOpen) closeDrawer();
          render();
          window.scrollTo({ top: 0, behavior: 'instant' });
        });
      }

      drawerTabs.forEach(tab => {
        tab.addEventListener('click', () => {
          switchDrawerTab(tab.getAttribute('data-tab'));
        });
      });

      // ── Swipe (só no celular, via eventos de touch) para trocar de aba
      // dentro do drawer "You Decided That": arrastar p/ esquerda vai pra
      // próxima aba, arrastar p/ direita volta pra anterior.
      (function initDrawerTabSwipe() {
        const drawerContent = document.querySelector('#categoryDrawer .drawer-content');
        if (!drawerContent || drawerTabs.length < 2) return;

        const SWIPE_MIN_DIST = 55;      // distância horizontal mínima (px)
        const SWIPE_MAX_OFF_AXIS = 65;   // tolerância de desvio vertical (px)

        let startX = 0;
        let startY = 0;
        let tracking = false;

        drawerContent.addEventListener('touchstart', (e) => {
          if (e.touches.length !== 1) { tracking = false; return; }
          startX = e.touches[0].clientX;
          startY = e.touches[0].clientY;
          tracking = true;
        }, { passive: true });

        drawerContent.addEventListener('touchend', (e) => {
          if (!tracking) return;
          tracking = false;
          const touch = e.changedTouches && e.changedTouches[0];
          if (!touch) return;

          const deltaX = touch.clientX - startX;
          const deltaY = touch.clientY - startY;

          if (Math.abs(deltaX) < SWIPE_MIN_DIST) return;
          if (Math.abs(deltaY) > SWIPE_MAX_OFF_AXIS) return;

          const currentIndex = drawerTabs.findIndex(t => t.classList.contains('active'));
          if (currentIndex === -1) return;

          let nextIndex;
          if (deltaX < 0) {
            // Arrastou pra esquerda -> próxima aba
            nextIndex = currentIndex + 1;
          } else {
            // Arrastou pra direita -> aba anterior
            nextIndex = currentIndex - 1;
          }

          if (nextIndex < 0 || nextIndex >= drawerTabs.length) return;
          switchDrawerTab(drawerTabs[nextIndex].getAttribute('data-tab'));
        }, { passive: true });
      })();

      // ── Puxar para baixo no topo fecha o drawer (mobile) ──
      (function initDrawerPullToClose() {
        const drawerContent = document.querySelector('#categoryDrawer .drawer-content');
        if (!drawer || !drawerContent) return;

        const PULL_CLOSE_DISTANCE = 64;
        const PULL_MAX = 150;          // deslocamento máximo (rubber-band)
        const PULL_RESISTANCE = 190;   // quanto maior, mais "solto" no início
        const PULL_FLING_VELOCITY = 0.6; // px/ms — solta rápido fecha mesmo sem puxar muito
        let startX = 0;
        let startY = 0;
        let pulling = false;
        let pullOffset = 0;
        let pullLastY = 0;
        let pullLastTime = 0;
        let pullVelocity = 0;
        let closingTimer = 0;

        // Elemento que REALMENTE rola sob o dedo. Na aba Search o .drawer-content
        // fica overflow:hidden (scrollTop sempre 0) e quem rola é o
        // .search-drawer-results. Checar só o drawerContent fazia qualquer gesto
        // de "rolar pra cima" nos resultados ser sequestrado como "puxar pra
        // fechar" (preventDefault + drawer descendo). Agora o gesto só vira
        // pull-to-close se COMEÇOU no topo da área que está rolando.
        let pullScroller = drawerContent;
        let pullArmed = false;
        const findPullScroller = (el) => {
          while (el && el !== drawer && el.nodeType === 1) {
            if (el.scrollHeight > el.clientHeight + 1) {
              const oy = getComputedStyle(el).overflowY;
              if (oy === 'auto' || oy === 'scroll') return el;
            }
            el = el.parentElement;
          }
          return drawerContent;
        };

        const applyPullVars = (offset) => {
          const progress = Math.min(offset / PULL_MAX, 1);
          drawer.style.setProperty('--drawer-pull-y', `${offset}px`);
          drawer.style.setProperty('--drawer-pull-opacity', String(Math.max(0.55, 1 - progress * 0.45)));
          drawer.style.setProperty('--drawer-pull-scale', String(1 - progress * 0.06));
        };

        const clearPullStyles = () => {
          drawer.classList.remove('mobile-pull-dragging', 'mobile-pull-rebounding', 'mobile-pull-closing', 'mobile-pull-closing-active');
          drawer.style.removeProperty('--drawer-pull-y');
          drawer.style.removeProperty('--drawer-pull-opacity');
          drawer.style.removeProperty('--drawer-pull-scale');
        };

        const rebound = () => {
          drawer.classList.remove('mobile-pull-dragging');
          drawer.classList.add('mobile-pull-rebounding');
          drawer.style.removeProperty('--drawer-pull-y');
          drawer.style.removeProperty('--drawer-pull-opacity');
          drawer.style.removeProperty('--drawer-pull-scale');
          window.setTimeout(() => drawer.classList.remove('mobile-pull-rebounding'), 280);
        };

        drawer.addEventListener('touchstart', (e) => {
          pullArmed = false;
          if (!drawer.classList.contains('show') || !window.matchMedia('(max-width: 760px)').matches || e.touches.length !== 1) return;
          startX = e.touches[0].clientX;
          startY = e.touches[0].clientY;
          pullLastY = startY;
          pullLastTime = Date.now();
          pullVelocity = 0;
          pulling = false;
          pullOffset = 0;
          pullScroller = findPullScroller(e.target);
          pullArmed = pullScroller.scrollTop <= 1;
        }, { capture: true, passive: true });

        drawer.addEventListener('touchmove', (e) => {
          // Rolagem normal (gesto que não começou no topo): sai já na primeira
          // linha, sem matchMedia nem leitura de layout a cada touchmove.
          if (!pullArmed && !pulling) return;
          if (!drawer.classList.contains('show') || e.touches.length !== 1) return;
          const dx = e.touches[0].clientX - startX;
          const dy = e.touches[0].clientY - startY;
          if (pullScroller.scrollTop > 1 || dy <= 0 || dy <= Math.abs(dx)) return;

          e.preventDefault();
          e.stopPropagation();
          const now = Date.now();
          const dt = now - pullLastTime;
          if (dt > 0) pullVelocity = (e.touches[0].clientY - pullLastY) / dt;
          pullLastY = e.touches[0].clientY;
          pullLastTime = now;

          pulling = true;
          // Resistência tipo "rubber band": acompanha o dedo no começo e
          // vai ficando mais duro, igual ao gesto de fechar do Instagram.
          pullOffset = PULL_MAX * (1 - Math.exp(-dy / PULL_RESISTANCE));
          drawer.classList.remove('mobile-pull-rebounding');
          drawer.classList.add('mobile-pull-dragging');
          applyPullVars(pullOffset);
        }, { capture: true, passive: false });

        drawer.addEventListener('touchend', (e) => {
          if (!pulling) return;
          e.stopPropagation();
          pulling = false;
          const isFling = pullVelocity > PULL_FLING_VELOCITY && pullOffset > 24;
          if (pullOffset < PULL_CLOSE_DISTANCE && !isFling) {
            rebound();
            return;
          }
          if (closingTimer) return;
          drawer.classList.remove('mobile-pull-dragging', 'mobile-pull-rebounding');
          drawer.classList.add('mobile-pull-closing');
          requestAnimationFrame(() => drawer.classList.add('mobile-pull-closing-active'));
          closingTimer = window.setTimeout(() => {
            closingTimer = 0;
            clearPullStyles();
            closeDrawer();
          }, 260);
        }, { capture: true, passive: true });
      })();

      drawerItems.forEach(item => {
        item.addEventListener('click', () => {
          window.__posterReturnAfterSearch = null;
          const mode = item.getAttribute('data-mode');
          
          if (currentCategory !== mode) {
            if (window.__isReleaseCalendarMode && window.__isReleaseCalendarMode()) {
              window.__setReleaseCalendarMode(false, { keepScroll: true });
            }
            currentCategory = mode;
            
            try {
              const kS = 'myanimerank_scrollY_' + currentCategory;
              const kE = 'myanimerank_expanded_' + currentCategory;
              localStorage.removeItem(kS);
              sessionStorage.removeItem(kS);
              localStorage.removeItem(kE);
              sessionStorage.removeItem(kE);
            } catch(e) {}
            
            render();
            window.scrollTo({ top: 0, behavior: 'instant' });
          }
          closeDrawer();
        });
      });

      // Os três atalhos de lista reaproveitam exatamente o clique dos
      // itens correspondentes do drawer, mantendo hash, scroll e render.
      mobileBottomNavButtons
        .filter(button => button.hasAttribute('data-mobile-mode'))
        .forEach(button => {
          button.addEventListener('click', () => {
            const mode = button.getAttribute('data-mobile-mode');
            // Já está nessa lista (e o drawer está fechado): o ícone só leva ao topo.
            const drawerOpenNow = drawer.classList.contains('show')
              && drawer.getAttribute('aria-hidden') === 'false';
            if (mode === currentCategory && !drawerOpenNow && !(mode === 'watching' && window.__isReleaseCalendarMode && window.__isReleaseCalendarMode())) {
              const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
              window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
              return;
            }
            const targetItem = drawerItems.find(item => item.getAttribute('data-mode') === mode);
            if (targetItem) targetItem.click();
          });
        });

      // Search e Menu são tratados no próprio nav, em captura, para que
      // nenhum elemento interno do ícone/label intercepte o toque. A
      // decisão de alternar usa o estado VISUAL real do drawer, evitando
      // qualquer dessincronia da variável isDrawerOpen.
      if (mobileBottomNavEl) {
        // Toque no ícone da lista em que já estamos: sobe ao topo (em captura,
        // antes de qualquer outro clique do menu, e sem recarregar a lista).
        mobileBottomNavEl.addEventListener('click', (event) => {
          const listBtn = event.target.closest('.mobile-nav-btn[data-mobile-mode]');
          if (!listBtn || !mobileBottomNavEl.contains(listBtn)) return;
          const mode = listBtn.getAttribute('data-mobile-mode');
          const drawerOpenNow = drawer.classList.contains('show')
            && drawer.getAttribute('aria-hidden') === 'false';
          const sameList = mode === currentCategory || listBtn.classList.contains('active');
          const inCalendar = mode === 'watching' && window.__isReleaseCalendarMode && window.__isReleaseCalendarMode();
          if (!sameList || drawerOpenNow || inCalendar) return;
          event.preventDefault();
          event.stopPropagation();
          const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          const behavior = reduce ? 'auto' : 'smooth';
          window.scrollTo({ top: 0, behavior });
          const root = document.scrollingElement || document.documentElement;
          if (root && root.scrollTop > 0) root.scrollTo({ top: 0, behavior });
        }, true);
        mobileBottomNavEl.addEventListener('click', (event) => {
          const button = event.target.closest('.mobile-nav-btn[data-mobile-action]');
          if (!button || !mobileBottomNavEl.contains(button)) return;

          event.preventDefault();
          event.stopPropagation();

          const action = button.getAttribute('data-mobile-action');
          const drawerIsVisible = drawer.classList.contains('show')
            && drawer.getAttribute('aria-hidden') === 'false';
          const activePanel = document.querySelector('#categoryDrawer .drawer-panel.active');
          const activeTab = activePanel ? activePanel.getAttribute('data-panel') : '';

          if (action === 'search') {
            if (drawerIsVisible && activeTab === 'search') {
              closeDrawer();
            } else {
              openDrawer('search', { focus: true });
            }
            return;
          }

          if (action === 'calendar') {
            const calendarBtn = document.getElementById('calendarBtn');
            if (calendarBtn && currentCategory === 'watching') calendarBtn.click();
            return;
          }

          if (action === 'menu') {
            if (drawerIsVisible && activeTab !== 'search') {
              closeDrawer();
            } else {
              openDrawer(MODE_TAB[currentCategory] || 'ranks', { focus: false });
            }
          }
        }, true);
      }
    }

    const __filteredListCache = new Map();
    function getFilteredData(mode) {
      if (!__filteredListCache.has(mode)) __filteredListCache.set(mode, computeFilteredData(mode));
      return __filteredListCache.get(mode);
    }
    function computeFilteredData(mode) {
      if (mode === 'all') {
        return animeData.filter(a => !planIds.has(a.id));
      } else if (mode === 'romance') {
        const romanceSet = new Set(romanceIds);
        return animeData.filter(a => romanceSet.has(a.id) && !planIds.has(a.id));
      } else if (mode === 'isekai') {
        const isekaiSet = new Set(isekaiIds);
        return animeData.filter(a => isekaiSet.has(a.id) && !planIds.has(a.id));
      } else if (mode === 'incomplete') {
        return animeData.filter(anime => anime.info && (anime.info.includes('pause-icon') || anime.info.includes('⏸')) && !planIds.has(anime.id));
      } else if (mode === 'plan') {
        return planToWatchData;
      } else if (mode === 'watching') {
        return watchingData;
      } else if (mode === 'sports') {
        const sportsSet = new Set(sportsIds);
        return animeData.filter(a => sportsSet.has(a.id) && !planIds.has(a.id));
      } else if (mode === 'mecha') {
        const mechaSet = new Set(mechaIds);
        return animeData.filter(a => mechaSet.has(a.id) && !planIds.has(a.id));
      } else if (mode === 'announced') {
        const watchedAnnounced = animeData.filter(a => getComingSoonKeys(a.id).length && !planIds.has(a.id));
        // Quando o anime já existe no All Ranking, essa é a entrada
        // canônica para Announced Sequels. A temporada atual continua
        // normalmente em Watching Now, mas não duplica o card aqui
        // (casos como Kingdom e DanMachi).
        const watchedAnnouncedIds = new Set(watchedAnnounced.map(a => a.id));
        const watchingAnnounced = watchingData.filter(a =>
          getComingSoonKeys(a.id).length && !watchedAnnouncedIds.has(a.id)
        );
        const planAnnounced = planToWatchData.filter(a => getComingSoonKeys(a.id).length);
        // Ordena pela mesma sequência das chaves em nextSeasonMap, em vez
        // da ordem original de animeData/watchingData/planToWatchData.
        const nextSeasonOrder = Object.keys(nextSeasonMap);
        const byNextSeasonOrder = (a, b) => nextSeasonOrder.indexOf(a.id) - nextSeasonOrder.indexOf(b.id);
        watchedAnnounced.sort(byNextSeasonOrder);
        watchingAnnounced.sort(byNextSeasonOrder);
        planAnnounced.sort(byNextSeasonOrder);
        // Ordena por data prevista de lançamento (Jan 2027, Apr 2027, ... 2027, TBA);
        // empates mantêm a ordem original de nextSeasonMap.
        const combinedAnnounced = [...watchedAnnounced, ...watchingAnnounced, ...planAnnounced];
        const orderIdx = new Map(combinedAnnounced.map((a, i) => [a, i]));
        combinedAnnounced.sort((a, b) => {
          const ka = getAnnouncedDateGroup(a.id).sortKey;
          const kb = getAnnouncedDateGroup(b.id).sortKey;
          if (ka !== kb) return ka === Infinity ? 1 : kb === Infinity ? -1 : ka - kb;
          return orderIdx.get(a) - orderIdx.get(b);
        });
        return combinedAnnounced;
      } else if (mode === 'upcoming') {
        return upcomingAnimeData;
      } else if (mode === 'favEpisodes') {
        return (typeof favoriteEpisodesData !== 'undefined' && Array.isArray(favoriteEpisodesData))
          ? favoriteEpisodesData
          : [];
      } else if (mode === 'trueCharacters') {
        return (typeof trueCharactersData !== 'undefined' && Array.isArray(trueCharactersData))
          ? trueCharactersData
          : [];
      } else if (mode === 'seasonRanks') {
        return (typeof seasonRanksData !== 'undefined' && Array.isArray(seasonRanksData))
          ? seasonRanksData
          : [];
      }
      return [];
    }

    let __lastWarmCategory = '';
    function warmCategoryOnIntent(event) {
      const button = event.target.closest('.drawer-item[data-mode]');
      const mode = button && button.getAttribute('data-mode');
      if (!mode || mode === currentCategory || mode === __lastWarmCategory
          || mode === 'announced' || mode === 'favEpisodes') return;
      if (navigator.connection && navigator.connection.saveData) return;
      __lastWarmCategory = mode;
      const mobile = window.matchMedia('(max-width: 600px)').matches;
      // Todas as listas usam o mesmo aquecimento leve do Plan to Watch.
      getFilteredData(mode).slice(0, 6).forEach(anime => {
        const src = mobile ? mobileCardSearchThumbSrc(anime.img) : anime.img;
        if (src) preloadLightboxPoster(src, 'low');
      });
    }
    document.addEventListener('pointerover', warmCategoryOnIntent, { passive: true });
    document.addEventListener('pointerdown', warmCategoryOnIntent, { passive: true });

    // Coming Soon: conta um por card, incluindo as entradas extras
    // ("one-piece#2", "haikyuu#2"...), igual ao que a lista renderiza.
    function countAnnouncedCards(data) {
      return data.reduce((total, anime) => total + getComingSoonKeys(anime.id).length, 0);
    }

    function updateDrawerCounts() {
      document.querySelectorAll('[data-count-mode]').forEach(el => {
        const mode = el.getAttribute('data-count-mode');
        if (UNAVAILABLE_MODES.has(mode)) { el.textContent = 'Coming soon'; return; }
        const n = mode === 'announced'
          ? countAnnouncedCards(getFilteredData(mode)) + upcomingAnimeData.length
          : getFilteredData(mode).length;
        const nouns = { favEpisodes: ['Episode', 'Episodes'], trueCharacters: ['Character', 'Characters'], seasonRanks: ['Entry', 'Entries'] }[mode] || ['Anime', 'Animes'];
        el.textContent = n + ' ' + (n === 1 ? nouns[0] : nouns[1]);
      });
    }

    function renderWatchingList(data) {
      const groups = {};
      const noSeason = [];

      data.forEach(anime => {
        const key = anime.season || null;
        if (key) {
          (groups[key] = groups[key] || []).push(anime);
        } else {
          noSeason.push(anime);
        }
      });

      const seasonKeys = Object.keys(groups).sort((a, b) => {
        const ia = WATCHING_SEASON_ORDER.indexOf(a);
        const ib = WATCHING_SEASON_ORDER.indexOf(b);
        if (ia === -1 && ib === -1) return a.localeCompare(b);
        if (ia === -1) return -1;
        if (ib === -1) return 1;
        return ia - ib;
      });

      let html = '';

      // Com filtro de ano ativo, a lista mostra só os animes daquele ano —
      // não faz sentido preencher a linha com cards placeholder "Undefined"
      // nem esconder o cabeçalho "Non-Seasonal Anime" (que normalmente é só
      // um marcador invisível no DOM, ver .season-header-novisual no CSS):
      // aqui ele aparece de verdade, com o contador, pra dar contexto.
      const yearMode = isListFilterActive();

      // Preenche a "vaga" de uma divisão (sem temporada / temporada) que não
      // fecha uma linha inteira do grid (3 colunas no desktop) com o mesmo
      // card placeholder "Undefined" usado no Coming Soon — evita espaço
      // vazio no fim da linha. Some no mobile (ver regra
      // ol.ranking.category-watching li.anime-item--placeholder no CSS) e
      // também não entra enquanto o filtro de ano estiver ativo.
      const watchingAmbientPool = [];
      data.forEach(anime => {
        const src = (anime.img && anime.img.trim()) ? anime.img : '';
        if (src) watchingAmbientPool.push(src);
      });
      let watchingPlaceholderCounter = 0;
      function fillWatchingRow(count) {
        if (yearMode) return '';
        const fillCount = count % ANNOUNCED_GRID_COLUMNS === 0 ? 0 : ANNOUNCED_GRID_COLUMNS - (count % ANNOUNCED_GRID_COLUMNS);
        let out = '';
        for (let i = 0; i < fillCount; i++) {
          const pick = watchingAmbientPool.length
            ? watchingAmbientPool[watchingPlaceholderCounter++ % watchingAmbientPool.length]
            : ANNOUNCED_PLACEHOLDER_IMG;
          out += createAnnouncedPlaceholderCard('', pick, 'watching');
        }
        return out;
      }

      if (noSeason.length) {
        html += `<li class="season-header${yearMode ? '' : ' season-header-novisual'}" data-season="__no-season__" style="--season-color: ${WATCHING_NO_SEASON_LABEL.color};">
                  <span class="season-text">${WATCHING_NO_SEASON_LABEL.text}</span>
                  <span class="season-count">${noSeason.length} ${noSeason.length === 1 ? 'ANIME' : 'ANIMES'}</span>
                  <div class="season-line"></div>
                </li>`;
        html += noSeason.map(anime => createAnimeCard(anime, 'watching', WATCHING_NO_SEASON_LABEL.color)).join('');
        // html += fillWatchingRow(noSeason.length); // cards "Undefined" desativados no Watching Now
      }

      seasonKeys.forEach(key => {
        const seasonObj = WATCHING_SEASON_LABELS[key] || { text: key, color: "var(--muted)" };
        // Nota: não dá pra usar escapeHtml() aqui — é local a outro
        // escopo do arquivo e não existe dentro de renderWatchingList
        // (mesmo bug documentado no escapeHtml duplicado da busca).
        const escSeason = str => String(str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
        const seasonTextHtml = seasonObj.url
          ? `<a class="season-text season-text-link" href="${escSeason(seasonObj.url)}" target="_blank" rel="noopener">${escSeason(seasonObj.text)}</a>`
          : `<span class="season-text">${escSeason(seasonObj.text)}</span>`;
        html += `<li class="season-header" data-season="${key}" style="--season-color: ${seasonObj.color};">
                  ${seasonTextHtml}
                  <span class="season-count">${groups[key].length} ${groups[key].length === 1 ? 'ANIME' : 'ANIMES'}</span>
                  <div class="season-line"></div>
                </li>`;
        html += groups[key].map(anime => createAnimeCard(anime, 'watching', seasonObj.color)).join('');
        // html += fillWatchingRow(groups[key].length); // cards "Undefined" desativados no Watching Now
      });

      return html;
    }

    // Descobre o grupo de data prevista a partir do texto de nextSeasonMap
    // (ex: "Season 3 in Jan 2027" -> "Jan 2027"; "... in 2027" -> "2027";
    // "in Production"/sem data -> "TBA").
    function getAnnouncedDateGroup(key) {
      const info = String((nextSeasonMap[key] || {}).info || '');
      const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
      const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
      const m = info.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(20\d{2})/i);
      if (m) {
        const mi = months.indexOf(m[1].toLowerCase());
        const year = parseInt(m[2], 10);
        const colors = ['#FFFAFA', '#FFFAFA', '#f472b6', '#f472b6', '#f472b6', '#fbbf24', '#fbbf24', '#fbbf24', '#ef6a3a', '#ef6a3a', '#ef6a3a', '#FFFAFA'];
        // Título do cabeçalho: estação + ano + mês (ex: "Spring 2027 (April)").
        // O "label" curto (Jan 2027) continua sendo usado nas tags dos cards.
        const fullNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
        const seasonNames = ['Winter','Winter','Winter','Spring','Spring','Spring','Summer','Summer','Summer','Fall','Fall','Fall'];
        return { key: `${names[mi]} ${year}`, label: `${names[mi]} ${year}`, headerLabel: `${seasonNames[mi]} ${year} (${fullNames[mi]})`, color: colors[mi], sortKey: year * 100 + mi,
                 periodKey: `${seasonNames[mi].toLowerCase()}-${year}`, periodLabel: `${seasonNames[mi]} ${year}` };
      }
      const y = info.match(/\b(20\d{2})\b/);
      if (y) {
        const year = parseInt(y[1], 10);
        return { key: String(year), label: String(year), headerLabel: `sometime in ${year}`, color: '#34d399', sortKey: year * 100 + 13,
                 periodKey: `sometime-${year}`, periodLabel: `Sometime ${year}` };
      }
      return { key: 'TBA', label: 'TBA', color: '#94a3b8', sortKey: Infinity, periodKey: 'tba', periodLabel: 'TBA' };
    }

    // Entradas do nextSeasonMap que só contam o próximo episódio
    // (ex: "Episode 13 in 25/Jun/2027") não entram no Coming Soon.
    // Também dá pra forçar com hideFromComingSoon: true na entrada.
    function isComingSoonKey(key) {
      const e = nextSeasonMap[key];
      if (!e || e.hideFromComingSoon) return false;
      return !/\bepisode\s+\d+\s+in\b/i.test(String(e.info || ''));
    }
    function getComingSoonKeys(id) {
      return getAnnouncedKeys(id).filter(isComingSoonKey);
    }

    const ANNOUNCED_LIST_URL = "https://www.anime-planet.com/users/ptbr/lists/announced-sequels-1484121";
    // Temporadas que já têm página própria no MyAnimeList: o cabeçalho
    // dessas temporadas abre lá em vez de abrir na lista do Anime-Planet.
    // Pra adicionar uma nova temporada quando ela aparecer no MAL, é só
    // incluir a periodKey (ex: "summer-2027") aqui.
    const ANNOUNCED_SEASON_MAL_URLS = {
      'winter-2027': 'https://myanimelist.net/anime/season/2027/winter',
      'spring-2027': 'https://myanimelist.net/anime/season/2027/spring',
    };

    // Um anime pode ter mais de uma entrada em nextSeasonMap usando chaves
    // "id", "id#2", "id#3"... Cada chave vira um card na sua própria data.
    // A ordenação numérica mantém sempre a sequência #1, #2, #3...
    function getAnnouncedKeys(id) {
      return Object.keys(nextSeasonMap)
        .filter(k => k === id || k.startsWith(id + '#'))
        .sort((a, b) => {
          if (a === id) return -1;
          if (b === id) return 1;
          const suffixA = a.slice(id.length + 1);
          const suffixB = b.slice(id.length + 1);
          const numA = /^\d+$/.test(suffixA) ? Number(suffixA) : Infinity;
          const numB = /^\d+$/.test(suffixB) ? Number(suffixB) : Infinity;
          if (numA !== numB) return numA - numB;
          return a.localeCompare(b, undefined, {numeric: true});
        });
    }

    // Cada lista mantém sua própria posição de rotação por anime.
    // O índice avança quando o usuário sai da lista e volta para ela;
    // o Poster Lightbox consulta exatamente a mesma entrada ativa.
    const nextSeasonListCycleIndexes = new Map();
    const nextSeasonListVisited = new Set();

    // Retorna uma única chave ativa por anime/lista. Cada lista tem seu
    // próprio índice, para que voltar ao All Ranking não altere a seleção
    // que aparece, por exemplo, em Watching Now.
    function getActiveNextSeasonKey(id, mode = currentCategory, explicitKey = '') {
      const keys = getAnnouncedKeys(id);
      if (explicitKey && keys.includes(explicitKey)) return explicitKey;
      if (!keys.length) return null;
      const cycleId = `${mode || 'all'}:${id}`;
      const index = nextSeasonListCycleIndexes.get(cycleId) || 0;
      return keys[index % keys.length];
    }

    // Lê somente as linhas da entrada atualmente selecionada. Se essa
    // entrada tiver várias linhas próprias, elas continuam rotacionando
    // dentro da faixa normalmente.
    function getNextSeasonMapLines(id, explicitKey = '', mode = currentCategory) {
      const key = getActiveNextSeasonKey(id, mode, explicitKey);
      const info = key ? nextSeasonMap[key]?.info : null;
      if (!info) return [];
      return String(info)
        .split(/<\/br>|<br\s*\/?>/i)
        .map(line => formatNextSeasonText(line.trim()))
        .filter(Boolean);
    }

    // Registra uma visita à lista. Na primeira vez mantém a entrada #1;
    // nas próximas entradas na mesma lista avança uma posição (#2, #3...).
    function registerNextSeasonListVisit(mode, data) {
      if (['announced', 'favEpisodes', 'trueCharacters', 'seasonRanks'].includes(mode)
          || !Array.isArray(data)) return;
      const seenAnime = new Set();
      data.forEach(anime => {
        if (!anime || !anime.id || seenAnime.has(anime.id)) return;
        seenAnime.add(anime.id);
        const keys = getAnnouncedKeys(anime.id);
        if (keys.length < 2) return;
        const cycleId = `${mode || 'all'}:${anime.id}`;
        if (nextSeasonListVisited.has(cycleId)) {
          const current = nextSeasonListCycleIndexes.get(cycleId) || 0;
          nextSeasonListCycleIndexes.set(cycleId, (current + 1) % keys.length);
        } else {
          nextSeasonListVisited.add(cycleId);
          nextSeasonListCycleIndexes.set(cycleId, 0);
        }
      });
    }

    // Atualiza também listas reaproveitadas do cache. Sem isso o HTML antigo
    // continuaria mostrando a faixa combinada quando o usuário voltasse.
    function syncNextSeasonMapStrips(list, mode = currentCategory) {
      if (!list) return;
      list.querySelectorAll('.anime-item:not(.anime-item--placeholder)').forEach(item => {
        const explicitKey = item.getAttribute('data-ns-key') || '';
        const key = getActiveNextSeasonKey(item.id, mode, explicitKey);
        if (!key) return;
        const info = nextSeasonMap[key]?.info;
        if (!info) return;
        const lines = String(info)
          .split(/<\/br>|<br\s*\/?>/i)
          .map(line => formatNextSeasonText(line.trim()))
          .filter(Boolean);
        if (!lines.length) return;

        const meta = item.querySelector('.meta');
        if (!meta) return;
        let strip = meta.querySelector('.announce-strip--meta');
        if (!strip) {
          strip = document.createElement('div');
          strip.className = 'announce-strip announce-strip--meta';
          const infoRow = meta.querySelector('.info-row');
          const titleRow = meta.querySelector('.title-row');
          if (infoRow) infoRow.after(strip);
          else if (titleRow) titleRow.after(strip);
          else meta.appendChild(strip);
        }

        strip.removeAttribute('data-rotate-ready');
        if (lines.length > 1) strip.setAttribute('data-lines', JSON.stringify(lines));
        else strip.removeAttribute('data-lines');

        let track = strip.querySelector('.announce-track');
        if (!track) {
          track = document.createElement('div');
          track.className = 'announce-track';
          strip.appendChild(track);
        }
        track.style.animation = 'none';
        track.style.removeProperty('animation-duration');
        track.style.removeProperty('--marquee-distance');
        track.innerHTML = `<span class="announce-line">${lines[0]}</span>`;
      });
    }

    // Define a entrada correta para a prévia de Announced Sequels. Um item
    // vindo diretamente da lista mantém sua própria chave; fora dela, o
    // Poster Lightbox usa a mesma chave ativa que a faixa do card.
    function getPreferredAnnouncedKey(id, keys = getAnnouncedKeys(id), explicitKey = '') {
      if (explicitKey && keys.includes(explicitKey)) return explicitKey;
      if ((id === 'one-piece' || id === 'haikyuu') && keys.includes(id + '#2')) {
        return id + '#2';
      }
      return keys[0] || null;
    }

    // Card "placeholder" do Announced Sequels: preenche a vaga de uma
    // temporada futura que ainda não teve todos os animes confirmados.
    // Não representa um anime de verdade — por isso não tem número de
    // posição (sem counter, sem .rank) e não abre o poster lightbox (ver
    // guards por ".anime-item--placeholder" no click delegado e no
    // attachCardClicks). A CAPA (poster-wrap) não carrega mais nenhum
    // arquivo de imagem: é gerada automaticamente via CSS puro (ver
    // ".poster-wrap--placeholder" no style.css). ANNOUNCED_PLACEHOLDER_IMG
    // continua existindo só como imagem de fundo (ambient) de reserva,
    // quando o pool de pôsteres reais está vazio.
    const ANNOUNCED_PLACEHOLDER_IMG = 'assets/images/extras/unknown.webp';
    const ANNOUNCED_PLACEHOLDER_TITLE = 'Undefined';
    // Nº de colunas do grid de 3 colunas (ol.ranking desktop: repeat(3,1fr)),
    // usado só pra completar a linha de cada temporada com placeholders.
    const ANNOUNCED_GRID_COLUMNS = 3;
    function createAnnouncedPlaceholderCard(dateLabel = '', ambientImg = ANNOUNCED_PLACEHOLDER_IMG, variant = 'announced') {
      // variant "watching": usado no preenchimento de linha do Watching Now
      // (ver fillWatchingRow em renderWatchingList) — texto do info-row em
      // inglês ("Season X: Y episódios") e sem a faixa inferior
      // announce-strip ("SEASON X"), que ali ficaria redundante.
      const isWatching = variant === 'watching';
      const nsText = isWatching ? 'Season X: Y episódios' : (dateLabel ? `Season X in ${dateLabel}` : 'Season X');
      return `
        <li class="anime-item anime-item--placeholder has-next-season" aria-hidden="true">
          <div class="anime-item-ambient ready" data-ambient-fixed="1" aria-hidden="true" style="background-image:url('${ambientImg}')"></div>
          <div class="anime-item-ambient-shade" aria-hidden="true"></div>
          <div class="rank-wrap" aria-hidden="true"></div>
          <div class="poster-wrap poster-wrap--placeholder">
            <div class="placeholder-void" aria-hidden="true">?</div>
          </div>
          <div class="meta">
            <div class="title-row">
              <h3 class="title-anime">${ANNOUNCED_PLACEHOLDER_TITLE}</h3>
            </div>
            ${isWatching ? '' : `<div class="info-row">
              <p class="info">X temporada: Y episódios</p>
            </div>`}
            <div class="announce-strip announce-strip--meta">
              <div class="announce-track"><span class="announce-line">${nsText}</span></div>
            </div>
          </div>
        </li>
      `;
    }

    // Monta os grupos do Coming Soon (já ordenados, com Upcoming Animes no
    // meio). Usado pelo render e pelo seletor de período (desktop).
    function buildAnnouncedGroups(data) {
      const groups = new Map();
      data.forEach(anime => {
        const unwatched = watchingData.includes(anime) || planToWatchData.includes(anime);
        getComingSoonKeys(anime.id).forEach(key => {
          const g = getAnnouncedDateGroup(key);
          if (!groups.has(g.key)) groups.set(g.key, { g, items: [] });
          // Toda entrada, inclusive a chave-base, recebe nsKey explícita.
          // Assim cada card Announced Sequels e seu Poster Lightbox usam
          // exatamente a mesma chave (#1, #2, #3...).
          groups.get(g.key).items.push({ card: { ...anime, nsKey: key }, unwatched });
        });
      });

      const ordered = [...groups.values()].sort((x, y) =>
        x.g.sortKey === y.g.sortKey ? 0 : x.g.sortKey === Infinity ? 1 : y.g.sortKey === Infinity ? -1 : x.g.sortKey - y.g.sortKey);

      // Upcoming Animes (animes novos, não continuações) entram na mesma lista,
      // numa seção própria sempre ACIMA de qualquer grupo "sometime in {ano}"
      // (sortKey = ano*100+13, ver getAnnouncedDateGroup) e do TBA — ou seja,
      // logo depois do último grupo com data definida (mês/ano), antes do
      // primeiro grupo vago (sometime/TBA); no fim da lista se não houver
      // nenhum dos dois.
      if (upcomingAnimeData.length) {
        const upcomingGroup = {
          upcoming: true,
          g: { label: 'Upcoming Animes', headerLabel: 'Upcoming Animes', color: CATEGORY_HOVER_COLOR.upcoming || '#a3e635', periodKey: 'coming-soon', periodLabel: 'New anime' },
          items: upcomingAnimeData.map(anime => ({ card: anime, unwatched: false }))
        };
        const vagueIdx = ordered.findIndex(o => o.g.sortKey === Infinity || (o.g.sortKey % 100) === 13);
        if (vagueIdx === -1) ordered.push(upcomingGroup);
        else ordered.splice(vagueIdx, 0, upcomingGroup);
      }
      return ordered;
    }

    // Chips do seletor de período: Winter 2027, Spring 2027, ..., Coming soon,
    // Sometime 2027, TBA — na mesma ordem em que os grupos aparecem na lista.
    // Meses da mesma estação (Jan/Fev/Mar) viram um chip só.
    function getAnnouncedPeriodList() {
      const out = new Map();
      buildAnnouncedGroups(getFilteredData('announced')).forEach(({ g, items }) => {
        let p = out.get(g.periodKey);
        if (!p) { p = { key: g.periodKey, label: g.periodLabel, color: g.color, count: 0 }; out.set(g.periodKey, p); }
        p.count += items.length;
      });
      return [...out.values()];
    }

    function renderAnnouncedList(data) {
      const fullOrdered = buildAnnouncedGroups(data);
      // Seletor de período (desktop): mostra só os grupos do chip escolhido.
      const ordered = isPeriodFilterActive()
        ? fullOrdered.filter(o => o.g.periodKey === __selectedPeriod)
        : fullOrdered;

      // As artes dos placeholders vêm da lista completa, não da filtrada.
      const ambientPool = [];
      fullOrdered.forEach(({ g, items, upcoming }) => {
        if (upcoming) return;
        items.forEach(({ card }) => {
          const src = sequelsThumbSrc(card.img, card.nsKey);
          if (src) ambientPool.push({ groupKey: g.key, src });
        });
      });
      let placeholderCounter = 0;

      let html = '';
      ordered.forEach(({ g, items, upcoming }, groupIdx) => {
        const headerUrl = ANNOUNCED_SEASON_MAL_URLS[g.periodKey] || ANNOUNCED_LIST_URL;
        const headerText = upcoming
          ? `<span class="season-text">${g.headerLabel}</span>`
          : `<a class="season-text season-text-link" href="${headerUrl}" target="_blank" rel="noopener">${g.headerLabel || g.label}</a>`;
        const fillCount = (!upcoming && !isPeriodFilterActive() && g.sortKey !== Infinity && items.length < 6)
          ? (items.length % ANNOUNCED_GRID_COLUMNS === 0 ? 0 : ANNOUNCED_GRID_COLUMNS - (items.length % ANNOUNCED_GRID_COLUMNS))
          : 0;
        const countText = `${items.length} ${items.length === 1 ? 'ANIME' : 'ANIMES'}`;
        html += `<li class="season-header" data-short-label="${g.label}" style="--season-color: ${g.color};">
                  ${headerText}
                  <span class="season-count">${countText}</span>
                  <div class="season-line"></div>
                </li>`;
        html += items.map(({ card, unwatched }, idx) => upcoming
          ? createAnimeCard(card, 'upcoming', g.color, idx)
          : createAnimeCard(card, unwatched ? 'announced-unwatched' : 'announced', g.color)).join('');

        // Preenche a "vaga" das temporadas futuras que ainda não têm todos
        // os animes confirmados: completa a linha do grid (3 colunas) com
        // cards placeholder, em vez de deixar espaço vazio. Não se aplica
        // ao grupo "Upcoming Animes" nem ao TBA (sortKey Infinity), já que
        // esses dois já representam o "ainda sem data" por natureza.
        if (!upcoming && g.sortKey !== Infinity) {
          for (let i = 0; i < fillCount; i++) {
            const candidates = ambientPool.filter(p => p.groupKey !== g.key);
            const pick = candidates.length
              ? candidates[(placeholderCounter++ + groupIdx * 3) % candidates.length].src
              : ANNOUNCED_PLACEHOLDER_IMG;
            html += createAnnouncedPlaceholderCard(g.label, pick);
          }
        }
      });
      return html;
    }

    // ── Card diferenciado da lista "Peak Episodes" ──
    // "rank" aqui já vem calculado com empate considerado (ex: 1, 1, 3 —
    // ver renderFavoriteEpisodesList), não é mais o índice puro do array.
    function createFavoriteEpisodeCard(ep, rank = null, dataIndex = null) {
      if (!ep) return '';

      const topRankClass = rank === 1 ? ' rank-gold'
        : rank === 2 ? ' rank-silver'
        : rank === 3 ? ' rank-bronze'
        : '';

      // Galeria de imagens do carrossel: usa "ep.images" (array) se existir,
      // senão cai pra imagem única "ep.img". Com 2+ imagens, mostra as
      // mini-thumbnails com setas de navegação; com 1 só, mostra a imagem
      // grande sem carrossel.
      const gallery = Array.isArray(ep.images) && ep.images.length
        ? ep.images
        : (ep.img ? [ep.img] : []);
      const hasGallery = gallery.length > 1;
      const galleryAttr = hasGallery
        ? ` data-gallery='${JSON.stringify(gallery).replace(/'/g, "&apos;")}'`
        : '';

      // Índice inicial do carrossel: só marcamos uma miniatura como ativa
      // se a imagem grande (ep.img, ou gallery[0] na ausência dele) for
      // de fato uma das imagens do array "gallery". Muitas vezes ep.img é
      // uma capa/arte que não está entre as miniaturas — nesse caso nenhuma
      // fica marcada como selecionada até o usuário clicar numa.
      const initialSrc = ep.img || gallery[0] || '';
      const initialIndex = gallery.indexOf(initialSrc);

      const thumbsHtml = hasGallery
        ? gallery.map((src, i) => `
              <button type="button" class="fav-ep-thumb${i === initialIndex ? ' is-active' : ''}" data-index="${i}" aria-label="Ver imagem ${i + 1}">
                <img src="${src}" alt="" loading="lazy" decoding="async">
              </button>`).join('')
        : '';

      const thumbnavHtml = hasGallery ? `
            <div class="fav-ep-thumbnav">
              <button type="button" class="fav-ep-thumbnav-arrow fav-ep-thumbnav-prev" aria-label="Imagem anterior">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"></path></svg>
              </button>
              <div class="fav-ep-thumbstrip">${thumbsHtml}</div>
              <button type="button" class="fav-ep-thumbnav-arrow fav-ep-thumbnav-next" aria-label="Próxima imagem">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"></path></svg>
              </button>
            </div>` : '';

      // Contador "posição atual/total" sobreposto no canto da imagem grande,
      // ex: "1/5". Só aparece quando há um carrossel de fato (2+ imagens).
      const counterHtml = hasGallery
        ? `<span class="fav-ep-counter">${(initialIndex === -1 ? 1 : initialIndex + 1)}/${gallery.length}</span>`
        : '';

      // Selo de nota estilo IMDb — só aparece se "ep.rating" for definido.
      // Se "ep.imdbUrl" existir, o selo vira um link pra página do episódio no IMDb.
      const ratingInner = `<span class="fav-ep-rating-source">IMDb</span>
            <span class="fav-ep-rating-value">${ep.rating}<span class="fav-ep-rating-max">/10</span></span>`;
      const ratingHtml = (ep.rating !== undefined && ep.rating !== null && ep.rating !== '')
        ? (ep.imdbUrl
            ? `<a class="fav-ep-rating" href="${ep.imdbUrl}" target="_blank" rel="noopener">${ratingInner}</a>`
            : `<div class="fav-ep-rating">${ratingInner}</div>`)
        : '';

      // MNP = Minha Nota Pessoal
      // Selo com a nota pessoal (minha nota), sempre em /10, exibido antes do selo do IMDb.
      const myRatingHtml = (ep.myRating !== undefined && ep.myRating !== null && ep.myRating !== '')
        ? `<div class="fav-ep-my-rating">
            <span class="fav-ep-my-rating-source">MNP</span>
            <span class="fav-ep-my-rating-value">${ep.myRating}<span class="fav-ep-my-rating-max">/10</span></span>
          </div>`
        : '';

      // Botão do Crunchyroll, ao lado do selo do IMDb: no PC é só a logo,
      // no mobile a logo vem acompanhada do ícone de link externo (ver
      // CSS .fav-ep-crunchyroll-btn, que já cuida de esconder o svg no PC).
      const crunchyrollHtml = ep.crunchyrollUrl
        ? `<a class="fav-ep-crunchyroll-btn" href="${ep.crunchyrollUrl}" target="_blank" rel="noopener">
            <img class="fav-ep-crunchyroll-logo" src="assets/logos/crunchyroll.webp" alt="Crunchyroll" loading="lazy" decoding="async">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><path d="M15 3h6v6"></path><path d="M10 14 21 3"></path></svg>
          </a>`
        : '';

      // Monta a linha de selos na ordem MNP -> IMDb -> Crunchyroll, sem separador "//" entre eles.
      const ratingRowParts = [myRatingHtml, ratingHtml, crunchyrollHtml].filter(Boolean);
      const ratingRowHtml = ratingRowParts.length
        ? `<div class="fav-ep-rating-row">${ratingRowParts.join('')}</div>`
        : '';

      return `
        <li class="fav-ep-card${topRankClass}" id="${ep.id || ''}" data-fav-ep-index="${dataIndex == null ? '' : dataIndex}"${galleryAttr} style="--item-hover-color: #3b82f6;">
          <div class="fav-ep-ambient" aria-hidden="true"></div>
          <div class="fav-ep-ambient-shade" aria-hidden="true"></div>
          <div class="fav-ep-media">
            <div class="poster-wrap fav-ep-media-main">
              <img class="thumb fav-ep-main-img" data-src="${ep.img || gallery[0] || ''}" alt="${ep.anime || ''} - ${ep.episodeLabel || ''}" decoding="async">
              <div class="poster-fallback" aria-hidden="true"></div>
              ${counterHtml}
            </div>
            ${thumbnavHtml}
          </div>
          <div class="fav-ep-content">
            <div class="fav-ep-heading">
              <h3 class="fav-ep-anime"><span class="fav-ep-rank" aria-label="Posição ${rank != null ? rank : ''}">${rank != null ? `#${String(rank).padStart(2, '0')}` : ''}</span>${ep.anime || ''}</h3>
              <span class="fav-ep-episode fav-ep-anime-name">${ep.episodeLabel || ''}</span>
            </div>
            ${ratingRowHtml}
            <p class="fav-ep-note">${ep.note ? `<span class="fav-ep-quote-mark" aria-hidden="true">&ldquo;</span>${ep.note}<span class="fav-ep-quote-mark fav-ep-quote-mark-end" aria-hidden="true">&rdquo;</span>` : ''}</p>
          </div>
        </li>
      `;
    }

    // Calcula a posição de cada episódio levando em conta empate de MNP
    // (minha nota pessoal): quando dois episódios seguidos têm a mesma
    // MNP, os dois recebem a mesma posição (ex: os dois em "#1"), e o
    // próximo episódio com nota diferente pula pra posição real dele
    // (ex: "#3", nunca "#2") — é o chamado ranking "1224".
    // Presume que "data" já está ordenado da maior MNP pra menor.
    function computeFavEpisodeRanks(data) {
      const ranks = [];
      let lastRating = null;
      let lastRank = 0;
      data.forEach((ep, idx) => {
        const rating = (ep.myRating !== undefined && ep.myRating !== null && ep.myRating !== '')
          ? ep.myRating
          : null;
        if (rating !== null && rating === lastRating) {
          ranks.push(lastRank);
        } else {
          const rank = idx + 1;
          ranks.push(rank);
          lastRank = rank;
          lastRating = rating;
        }
      });
      return ranks;
    }

    function renderFavoriteEpisodesList(data) {
      if (!data.length) {
        return `<li class="fav-ep-empty">
          Nenhum episódio favorito adicionado ainda.<br>
          Abra o <code>index.html</code> no VSCode e preencha o array
          <code>favoriteEpisodesData</code> com os seus.
        </li>`;
      }
      const ranks = computeFavEpisodeRanks(data);
      return data.map((ep, idx) => createFavoriteEpisodeCard(ep, ranks[idx], idx)).join('');
    }


    // ── Carrossel de mini-thumbnails do card de episódio favorito ──
    // Troca a imagem grande ao clicar nas setas ‹ › ou numa das thumbnails,
    // sem disparar o clique do card (que abre o link em outra aba).
    function attachFavEpisodeGalleryControls() {
      document.querySelectorAll('.fav-ep-card[data-gallery]').forEach(card => {
        if (card.dataset._galleryAttached === '1') return;
        card.dataset._galleryAttached = '1';

        let gallery = [];
        try { gallery = JSON.parse(card.getAttribute('data-gallery')); } catch (e) {}
        if (!Array.isArray(gallery) || gallery.length < 2) return;

        const mainImg = card.querySelector('.fav-ep-main-img');
        const counterEl = card.querySelector('.fav-ep-counter');
        const thumbs = Array.from(card.querySelectorAll('.fav-ep-thumb'));
        const thumbstrip = card.querySelector('.fav-ep-thumbstrip');
        const ambient = card.querySelector('.fav-ep-ambient');
        const activeIdx = thumbs.findIndex(t => t.classList.contains('is-active'));
        // -1 quando nenhuma thumb começa ativa (capa não faz parte da
        // galeria): assim a 1ª clicada em "próxima" cai no índice 0, e em
        // "anterior" cai na última — em vez de pular a 2ª imagem.
        let index = activeIdx;

        // Guarda a imagem "comprometida" (a que fica de fato selecionada,
        // por clique ou pela capa inicial) pra poder voltar pra ela quando
        // o mouse sai de uma miniatura, depois de um hover de preview.
        let committedSrc = mainImg ? mainImg.getAttribute('data-src') : '';

        // Troca o wallpaper borrado do card junto com a imagem principal.
        // Mantém o estado "ready" mesmo se o carrossel emitir um evento
        // de scroll ao centralizar a miniatura selecionada.
        function setAmbient(src) {
          if (!ambient || !src || __MOBILE_LITE) return;
          ambient.dataset.paintedSource = src;
          ambient.classList.remove('ambient-baked');
          ambient.style.backgroundImage = `url("${src}")`;
          ambient.classList.add('ready');
        }

        function setMainImage(src) {
          if (!mainImg || !src) return;
          mainImg.setAttribute('data-src', src);
          mainImg.dataset.ambientSource = src;
          mainImg.src = src;
          setAmbient(src);
        }

        function goTo(i) {
          index = ((i % gallery.length) + gallery.length) % gallery.length;
          committedSrc = gallery[index];
          setMainImage(committedSrc);
          if (counterEl) counterEl.textContent = `${index + 1}/${gallery.length}`;
          thumbs.forEach((t, idx) => t.classList.toggle('is-active', idx === index));

          // Desliza a tira suavemente até a miniatura ativa quando ela
          // estiver fora da área visível, criando o efeito de carrossel.
          const activeThumb = thumbs[index];
          if (activeThumb && thumbstrip) {
            activeThumb.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
          }
        }

        thumbs.forEach((t, idx) => {
          t.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            goTo(idx);
          });

          // Preview ao passar o mouse: só troca a <img> grande, sem mexer
          // no índice/seleção nem na miniatura marcada como ativa.
          t.addEventListener('mouseenter', () => {
            setMainImage(gallery[idx]);
          });
          t.addEventListener('mouseleave', () => {
            setMainImage(committedSrc);
          });
        });

        const prevBtn = card.querySelector('.fav-ep-thumbnav-prev');
        const nextBtn = card.querySelector('.fav-ep-thumbnav-next');
        if (prevBtn) prevBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); goTo(index - 1); });
        if (nextBtn) nextBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); goTo(index + 1); });

        // ── Swipe (arrastar o dedo) na imagem grande — mobile ──
        // Arrastar pra esquerda avança pra próxima imagem, pra direita
        // volta pra anterior, igual às setas ‹ ›.
        const mediaMain = card.querySelector('.fav-ep-media-main');
        if (mediaMain) {
          const SWIPE_MIN_DISTANCE = 40;   // px mínimos no eixo X
          const SWIPE_MAX_OFF_AXIS = 60;   // tolerância no eixo Y
          const SWIPE_MAX_TIME = 600;      // ms
          let touchStartX = 0;
          let touchStartY = 0;
          let touchStartTime = 0;
          let touching = false;

          mediaMain.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) return;
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
            touchStartTime = Date.now();
            touching = true;
          }, { passive: true });

          mediaMain.addEventListener('touchend', (e) => {
            if (!touching) return;
            touching = false;

            const touch = e.changedTouches[0];
            const dx = touch.clientX - touchStartX;
            const dy = touch.clientY - touchStartY;
            const dt = Date.now() - touchStartTime;

            if (dt > SWIPE_MAX_TIME) return;
            if (Math.abs(dy) > SWIPE_MAX_OFF_AXIS) return;
            if (Math.abs(dx) < SWIPE_MIN_DISTANCE) return;

            e.preventDefault();
            e.stopPropagation();

            if (dx < 0) {
              goTo(index + 1); // arrastou pra esquerda = próxima imagem
            } else {
              goTo(index - 1); // arrastou pra direita = imagem anterior
            }
          });
        }
      });

      sizeAllFavEpThumbstrips();
    }

    // Trava a largura do carrossel de mini-thumbnails para caber SOMENTE
    // miniaturas inteiras — nunca deixa uma parcialmente cortada na borda.
    // Recalcula quantas thumbs (92px + 7px de gap, ou 62px no mobile) cabem
    // no espaço disponível e limita a largura do container a esse valor
    // exato, escondendo (via overflow) qualquer sobra incompleta.
    function sizeFavEpThumbstrip(strip) {
      const thumbs = strip.querySelectorAll('.fav-ep-thumb');
      if (thumbs.length < 2) return;

      // Libera a largura antes de medir, senão uma restrição aplicada
      // numa medição anterior distorceria a próxima leitura.
      strip.style.maxWidth = 'none';
      void strip.offsetWidth; // força reflow

      const thumbWidth = thumbs[0].getBoundingClientRect().width;
      const available = strip.clientWidth;
      if (!thumbWidth || !available) return;

      const cs = getComputedStyle(strip);
      const gap = parseFloat(cs.columnGap) || parseFloat(cs.gap) || 7;

      const count = Math.max(1, Math.floor((available + gap) / (thumbWidth + gap)));
      const exactWidth = count * thumbWidth + Math.max(0, count - 1) * gap;
      strip.style.maxWidth = exactWidth + 'px';
    }

    function sizeAllFavEpThumbstrips() {
      document.querySelectorAll('.fav-ep-thumbstrip').forEach(sizeFavEpThumbstrip);
    }

    let __favEpResizeTO = null;
    window.addEventListener('resize', () => {
      clearTimeout(__favEpResizeTO);
      __favEpResizeTO = setTimeout(sizeAllFavEpThumbstrips, 150);
    }, { passive: true });

    const __listDomCache = new Map();
    const __rankingInitialRenderLimit = 30;

    function balanceTrueCharacterCardLines(root = document) {
      root.querySelectorAll('ol.category-trueCharacters li.anime-item').forEach(card => {
        const characterName = card.querySelector('.title-anime');
        if (!characterName) return;

        // Mede o nome sem depender do tamanho fixo da fonte. Acima de
        // uma linha, a obra fica limitada a uma; caso contrário, pode
        // usar as duas linhas que sobraram.
        card.classList.remove('true-character-name-two-lines');
        const styles = getComputedStyle(characterName);
        const lineHeight = parseFloat(styles.lineHeight);
        const usesTwoLines = Number.isFinite(lineHeight)
          && characterName.getBoundingClientRect().height > lineHeight * 1.45;
        card.classList.toggle('true-character-name-two-lines', usesTwoLines);
      });
    }

    // A fonte (Outfit) carrega depois do render e muda a quebra de linha do nome
    // do personagem; remede quando ela termina de carregar.
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => balanceTrueCharacterCardLines(document)).catch(() => {});
    }

    let __trueCharacterBalanceResizeTO = null;
    window.addEventListener('resize', () => {
      clearTimeout(__trueCharacterBalanceResizeTO);
      __trueCharacterBalanceResizeTO = setTimeout(() => {
        balanceTrueCharacterCardLines(document);
      }, 100);
    }, { passive: true });

    // ── Troca de "área de trabalho" entre todas as listas ──
    // A lista antiga desliza pra fora e a nova entra pelo lado oposto, como
    // trocar de desktop virtual. A direção segue a ordem das setas do teclado
    // (a mesma ordem do swipe no mobile).
    const WORKSPACE_MODES = ['all', 'watching', 'plan'];
    let __lastRenderedCategory = null;
    let __workspaceAnimCleanup = null;
    // Direção imposta por quem trocou a lista (seta/swipe): +1 = nova lista
    // entra pela direita (seta →), -1 = entra pela esquerda (seta ←).
    // Assim a direção segue sempre a tecla, mesmo quando a ordem dá a volta
    // (ex.: All → Plan com →). 0 = deduz pela ordem das listas (drawer/menu).
    let __forcedSlideDir = 0;
    // Eixo imposto junto com __forcedSlideDir ('x' = slide horizontal). Usado
    // pela troca de ano, que anima mesmo sem mudar de lista.
    let __forcedSlideAxis = null;

    function getWorkspaceSlideDirection(from, to) {
      if (!from || !to || from === to) return 0;
      // Entre as 3 listas principais vale a ordem das setas/swipe.
      if (WORKSPACE_MODES.includes(from) && WORKSPACE_MODES.includes(to)) {
        const order = window.matchMedia('(max-width: 760px)').matches
          ? MOBILE_SWIPE_NAV_ORDER
          : ARROW_NAV_ORDER;
        const a = order.indexOf(from), b = order.indexOf(to);
        if (a !== -1 && b !== -1) return b > a ? 1 : -1;
      }
      // Qualquer outra lista: segue a ordem em que aparecem no drawer
      // (para baixo = entra pela direita, para cima = pela esquerda).
      const drawerOrder = drawerItems.map(el => el.getAttribute('data-mode'));
      const a = drawerOrder.indexOf(from), b = drawerOrder.indexOf(to);
      if (a === -1 || b === -1) return 1;
      return b > a ? 1 : -1;
    }

    function playWorkspaceSwitch(oldList, newList, dir, axis = 'x') {
      if (!oldList || !newList || !dir || !container.animate) return;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      if (__workspaceAnimCleanup) __workspaceAnimCleanup();

      const ghost = oldList.cloneNode(true);
      ghost.removeAttribute('id');
      ghost.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
      ghost.setAttribute('aria-hidden', 'true');
      ghost.setAttribute('inert', '');
      ghost.style.cssText += ';position:absolute;top:0;left:0;width:' + container.clientWidth + 'px;pointer-events:none;';

      const prevPosition = container.style.position;
      const prevOverflowX = container.style.overflowX;
      container.style.position = 'relative';
      container.style.overflowX = 'clip';
      container.appendChild(ghost);

      // Clone leve: descarta os cards que estão bem abaixo da área visível
      // (ninguém vê isso durante a animação) pra não pesar em listas grandes.
      try {
        const limitY = window.innerHeight + 300;
        const kids = Array.from(ghost.children);
        const tops = kids.map(k => k.getBoundingClientRect().top);
        for (let i = kids.length - 1; i >= 0 && tops[i] > limitY; i--) kids[i].remove();
      } catch (e) {}

      const opts = { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' };
      // Troca pelo drawer: vertical. dir > 0 (lista mais abaixo no drawer)
      // = a nova lista surge por baixo; dir < 0 = surge por cima.
      // Setas/swipe continuam na horizontal.
      let outFrames, inFrames;
      if (axis === 'y') {
        const dist = 90;
        outFrames = [
          { transform: 'translateY(0) scale(1)', opacity: 1 },
          { transform: `translateY(${-dir * dist}px) scale(0.98)`, opacity: 0 }
        ];
        inFrames = [
          { transform: `translateY(${dir * dist}px) scale(0.98)`, opacity: 0 },
          { transform: 'translateY(0) scale(1)', opacity: 1 }
        ];
      } else {
        outFrames = [
          { transform: 'translateX(0) scale(1)', opacity: 1 },
          { transform: `translateX(${-dir * 100}%) scale(0.96)`, opacity: 0 }
        ];
        inFrames = [
          { transform: `translateX(${dir * 100}%) scale(0.96)`, opacity: 0 },
          { transform: 'translateX(0) scale(1)', opacity: 1 }
        ];
      }
      const outAnim = ghost.animate(outFrames, opts);
      const inAnim = newList.animate(inFrames, opts);

      let done = false;
      const cleanup = () => {
        if (done) return;
        done = true;
        try { outAnim.cancel(); } catch (e) {}
        try { inAnim.cancel(); } catch (e) {}
        if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
        container.style.position = prevPosition;
        container.style.overflowX = prevOverflowX;
        if (__workspaceAnimCleanup === cleanup) __workspaceAnimCleanup = null;
      };
      __workspaceAnimCleanup = cleanup;
      inAnim.onfinish = cleanup;
      inAnim.oncancel = cleanup;
    }

    function render() {
      // "upcoming" não tem mais lista própria: vive dentro de Announced (Coming Soon).
      if (currentCategory === 'upcoming') currentCategory = 'announced';
      // Lista indisponível nunca é exibida (ver UNAVAILABLE_MODES).
      if (UNAVAILABLE_MODES.has(currentCategory)) currentCategory = 'all';
      // O ano filtrado é de cada lista: ao trocar de lista, limpa.
      if (__lastRenderedCategory && __lastRenderedCategory !== currentCategory) { __selectedYear = null; __selectedPeriod = null; __selectedStudio = null; __selectedPlot = null; }
      const categoryVisitData = getRenderData(currentCategory);
      if (__lastRenderedCategory !== currentCategory) {
        registerNextSeasonListVisit(currentCategory, categoryVisitData);
      }
      if (__cancelScrollRestore) __cancelScrollRestore();
      __posterRenderGeneration++;
      __posterLoadJobs.length = 0;
      __posterOptimizeJobs.forEach(job => { delete job.img.dataset.cardOptimizing; });
      __posterOptimizeJobs.length = 0;
      if (__posterOptimizeResumeTimer) {
        clearTimeout(__posterOptimizeResumeTimer);
        __posterOptimizeResumeTimer = 0;
      }
      // Todas as listas usam o mesmo processamento das capas.
      __posterOptimizePausedUntil = 0;
      if (posterObserver) posterObserver.disconnect();
      if (ambientVisibilityObserver) ambientVisibilityObserver.disconnect();
      const mobile = window.matchMedia('(max-width: 600px)').matches;
      const dynamic = currentCategory === 'watching' || currentCategory === 'announced';
      const key = currentCategory + ':' + mobile + ':' + (dynamic ? __watchProgressRevision : 0)
        + (isYearFilterActive() ? ':y' + __selectedYear : '')
        + (isStudioFilterActive() ? ':s' + __selectedStudio : '')
        + (isPlotFilterActive() ? ':t' + __selectedPlot : '')
        + (isPeriodFilterActive() ? ':p' + __selectedPeriod : '');
      let list = __listDomCache.get(key);
      const reused = !!list;
      if (reused) __listDomCache.delete(key);
      else {
        list = document.createElement('ol');
        list.id = 'animeRankingList';
        const rankingModeClass = currentCategory === 'favEpisodes'
          ? 'mode-fav-episodes'
          : currentCategory === 'seasonRanks'
            ? 'mode-season-ranks'
            : 'mode-true-characters';
        list.className = 'ranking ' + rankingModeClass + ' category-' + currentCategory;
        const data = categoryVisitData;
        const usesStandardCards = currentCategory !== 'watching'
          && currentCategory !== 'announced'
          && currentCategory !== 'favEpisodes';
        const shouldDeferCards = usesStandardCards && data.length > __rankingInitialRenderLimit;
        if (shouldDeferCards) {
          list.__deferredRankingData = data;
          list.__deferredRankingMode = currentCategory;
        }
        const renderedData = shouldDeferCards
          ? data.slice(0, __rankingInitialRenderLimit)
          : data;
        list.innerHTML = currentCategory === 'watching' ? renderWatchingList(data)
          : currentCategory === 'announced' ? renderAnnouncedList(data)
          : currentCategory === 'favEpisodes' ? renderFavoriteEpisodesList(data)
          : renderedData.map((anime, idx) => createAnimeCard(anime, currentCategory, null, getCardRankIndex(anime, currentCategory, idx))).join('');
        applyYearRankNumbers(list);
      }
      __listDomCache.set(key, list);
      while (__listDomCache.size > 4) __listDomCache.delete(__listDomCache.keys().next().value);
      const __prevList = container.firstElementChild;
      let __slideDir = getWorkspaceSlideDirection(__lastRenderedCategory, currentCategory);
      const __fromKeys = __forcedSlideDir !== 0;
      const __forcedAxis = __forcedSlideAxis;
      __forcedSlideAxis = null;
      let __slideAxis = 'x';
      if (__slideDir !== 0 && __fromKeys) {
        __slideDir = __forcedSlideDir;
        if (__forcedAxis) __slideAxis = __forcedAxis;
      } else if (__slideDir === 0 && __fromKeys && __forcedAxis) {
        // Mesma lista, conteúdo diferente (troca de ano): anima do mesmo jeito.
        __slideDir = __forcedSlideDir;
        __slideAxis = __forcedAxis;
      } else if (__slideDir !== 0) {
        // Drawer/menu: sempre pela ordem do drawer, animação vertical.
        __slideAxis = 'y';
        const __dOrder = drawerItems.map(el => el.getAttribute('data-mode'));
        const __da = __dOrder.indexOf(__lastRenderedCategory), __db = __dOrder.indexOf(currentCategory);
        if (__da !== -1 && __db !== -1 && __da !== __db) __slideDir = __db > __da ? 1 : -1;
      }
      __forcedSlideDir = 0;
      if (__workspaceAnimCleanup && __slideDir === 0) __workspaceAnimCleanup();
      if (container.firstElementChild !== list) container.replaceChildren(list);
      if (__slideDir && __prevList && __prevList !== list) playWorkspaceSwitch(__prevList, list, __slideDir, __slideAxis);
      // Sincroniza a faixa com a entrada ativa mesmo quando a lista veio do
      // cache. Assim cada retorno mostra uma única chave diferente.
      syncNextSeasonMapStrips(list, currentCategory);
      // O info é sempre o fixo em toda lista; o Next Season só aparece no hover do card.
      // (Sem a classe .show-next-season na <ol>, o CSS já mostra info por padrão.)
      list.classList.remove('show-next-season');
      __lastRenderedCategory = currentCategory;
      updatePageTexts();
      updateYearBar();
      updatePlotBar();
      // SELETOR DE STUDIOS DESATIVADO — descomente a linha abaixo (e o atalho de teclado) pra reativar.
      // updateStudioBar();
      selectDrawerItem(currentCategory);
      updateMobileBottomNav();
      updateFilterButtonText();
      updateGlowColor(currentCategory);
      updateURLForCategory(currentCategory);
      loadMoreContainer.style.display = 'flex';
      initLoadMore();
      initPosterImages(list);
      observeSeasonTitles(list);
      balanceTrueCharacterCardLines(list);
      if (!reused) {
        attachInternalLinks();
        attachCardClicks();
        attachFavEpisodeGalleryControls();
      }
      initAnnounceStrips();
      if (window.__refreshScrollFab) window.__refreshScrollFab();
    }

    function attachCardClicks() {
      document.querySelectorAll('.anime-item').forEach(item => {
        if (item.dataset._malAttached === '1') return;
        item.dataset._malAttached = '1';

        // Card "placeholder" do Announced Sequels: sem anime de verdade
        // associado, então nem cursor de pointer nem clique fazem nada.
        if (item.classList.contains('anime-item--placeholder')) {
          item.style.cursor = 'default';
          return;
        }

        const animePlanetUrl = item.getAttribute('data-anime-planet-url');
        const isWatchingCard = !!animePlanetUrl;
        const canNavAll = item.hasAttribute('data-nav-all');
        const isTrueCharacterCard = item.hasAttribute('data-character-origin');
        const isSeasonRankCard = currentCategory === 'seasonRanks';

        item.style.cursor = isWatchingCard || canNavAll || isSeasonRankCard ? 'pointer' : 'default';
        if (isTrueCharacterCard) {
          item.removeAttribute('role');
          item.removeAttribute('tabindex');
          item.removeAttribute('aria-haspopup');
          item.removeAttribute('aria-expanded');
        }
        
        item.addEventListener('click', function(e) {
          if (e.target.closest('a') || e.target.closest('.watch-progress-inc') || e.target.closest('.watch-progress-dec')) return;

          const selection = window.getSelection();
          if (selection && selection.toString().length > 0) return;

          if (isWatchingCard) {
            window.open(animePlanetUrl, '_blank', 'noopener');
            return;
          }

          const animeId = this.id;

          if (canNavAll) {
            navigateToAnimeInCategory(animeId, 'all');
          }
        });
      });
    }

    // Lista compartilhada dos "announce strips" atualmente preparados —
    // junto com o listener de resize único abaixo, evita o bug de vazar um
    // novo `window.addEventListener('resize', ...)` a cada render() (cada
    // troca de categoria criava um listener novo que nunca era removido,
    // e cada um segurava referências aos elementos antigos na memória).
    let __announceStripsPrepared = [];
    let __announceResizeListenerAdded = false;
    let __announceResizeTO = null;

    function __measureAndStartAnnounceStrips() {
      // Descarta entradas de renders antigos cujo elemento já saiu do DOM.
      __announceStripsPrepared = __announceStripsPrepared.filter(({ strip }) => strip.isConnected);

      const PX_PER_SEC = 22;
      const widths = __announceStripsPrepared.map(({ track }) => track.children[0].getBoundingClientRect().width);

      __announceStripsPrepared.forEach(({ track }, i) => {
        const singleWidth = widths[i];
        if (!singleWidth) return;
        const duration = singleWidth / PX_PER_SEC;

        track.style.animation = 'none';
        track.style.setProperty('--marquee-distance', `-${singleWidth}px`);
        track.style.animationDuration = `${duration}s`;
      });

      requestAnimationFrame(() => {
        __announceStripsPrepared.forEach(({ track }, i) => {
          const singleWidth = widths[i];
          if (!singleWidth) return;
          const duration = singleWidth / PX_PER_SEC;
          track.style.animation = `announce-marquee ${duration}s linear infinite`;
        });
      });
    }

    function initAnnounceStrips() {
      const currentStrips = Array.from(document.querySelectorAll('.announce-strip[data-lines]'));
      __announceStripsPrepared = currentStrips.filter(strip => strip.dataset.rotateReady === '1')
        .map(strip => ({strip, track: strip.querySelector('.announce-track')})).filter(entry => entry.track);
      const strips = currentStrips.filter(strip => strip.dataset.rotateReady !== '1');

      if (strips.length) {
        strips.forEach(strip => {
          strip.dataset.rotateReady = '1';

          let lines;
          try { lines = JSON.parse(strip.getAttribute('data-lines')); } catch (e) { return; }
          if (!Array.isArray(lines) || lines.length < 2) return;

          const track = strip.querySelector('.announce-track');
          if (!track) return;

          const joined = lines.join('&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;');
          track.innerHTML =
            `<span class="announce-line">${joined}</span>` +
            `<span class="announce-line">${joined}</span>`;

          __announceStripsPrepared.push({ strip, track });
        });

        __measureAndStartAnnounceStrips();
        if (document.fonts && document.fonts.ready) {
          document.fonts.ready.then(__measureAndStartAnnounceStrips);
        }
      }

      // Listener de resize registrado uma única vez, não a cada render().
      if (!__announceResizeListenerAdded) {
        __announceResizeListenerAdded = true;
        window.addEventListener('resize', () => {
          clearTimeout(__announceResizeTO);
          __announceResizeTO = setTimeout(__measureAndStartAnnounceStrips, 200);
        }, { passive: true });
      }
    }


    function setupFirstVisitButtonState() {
      filterBtnEl.classList.add('icon-only');
      if (filterBtnText) filterBtnText.style.display = 'none';
    }

    function initLoadMore() {
      const list = document.getElementById('animeRankingList');
      if (!list) return;

      let btn = document.getElementById('toggleBtn');
      let btnText = document.getElementById('btnText');
      const items = list.querySelectorAll('.anime-item');
      const deferredRankingData = Array.isArray(list.__deferredRankingData)
        ? list.__deferredRankingData
        : null;
      const deferredRankingMode = list.__deferredRankingMode || currentCategory;
      const totalItemCount = deferredRankingData ? deferredRankingData.length : items.length;

      const limit = 30;
      
      const isMobileLoadMore = window.matchMedia('(max-width: 600px)').matches;
      const expandedKey = 'myanimerank_expanded_' + (isMobileLoadMore ? 'mobile_' : 'desktop_') + currentCategory;
      let isExpanded = false;
      try {
        const savedExpanded = sessionStorage.getItem(expandedKey) ?? localStorage.getItem(expandedKey);
        isExpanded = savedExpanded === 'true';
      } catch(e) {}

      // Toda lista comum começa com o mesmo lote no refresh,
      // independentemente do estado antigo do botão Mostrar Tudo.
      if (deferredRankingData && items.length < totalItemCount && isExpanded) {
        isExpanded = false;
        try {
          sessionStorage.setItem(expandedKey, 'false');
          localStorage.setItem(expandedKey, 'false');
        } catch(e) {}
      }

      if (btn) btn.classList.remove('active');
      if (btnText) btnText.innerText = "Mostrar Tudo";

      function appendDeferredRankingItems() {
        if (!deferredRankingData) return;
        const renderedCount = list.querySelectorAll('.anime-item').length;
        if (renderedCount >= deferredRankingData.length) return;
        const html = deferredRankingData
          .slice(renderedCount)
          .map((anime, offset) => createAnimeCard(anime, deferredRankingMode, null, getCardRankIndex(anime, deferredRankingMode, renderedCount + offset)))
          .join('');
        list.insertAdjacentHTML('beforeend', html);
        applyYearRankNumbers(list);
        attachInternalLinks();
        attachCardClicks();
        initPosterImages(list);
        observeSeasonTitles(list);
        initAnnounceStrips();
        balanceTrueCharacterCardLines(list);
      }

      function updateVisibility(animate = false) {
        if (isExpanded) appendDeferredRankingItems();
        const currentItems = list.querySelectorAll('.anime-item');
        const headers = list.querySelectorAll('.season-header');

        // O botão Mostrar Tudo/Mostrar Menos usa um corte fixo.
        // Fechado: mostra exatamente até o limite. Aberto: mostra todos.
        const cutoff = Math.min(limit, currentItems.length);

        currentItems.forEach((item, index) => {
          if (isExpanded) {
            item.classList.remove('hidden-item');
            if (animate && index >= cutoff && index < cutoff + 12) {
              item.classList.add('fade-in');
              item.addEventListener('animationend', () => item.classList.remove('fade-in'), { once: true });
            }
          } else {
            if (index < cutoff) {
              item.classList.remove('hidden-item');
            } else {
              item.classList.add('hidden-item');
              item.classList.remove('fade-in');
            }
          }
        });

        // Esconde o cabeçalho de temporada se nenhum item do grupo estiver visível.
        headers.forEach(header => {
          let sibling = header.nextElementSibling;
          let hasVisibleItem = false;
          while (sibling && !sibling.classList.contains('season-header')) {
            if (sibling.classList.contains('anime-item') && !sibling.classList.contains('hidden-item')) {
              hasVisibleItem = true;
              break;
            }
            sibling = sibling.nextElementSibling;
          }
          header.classList.toggle('hidden-item', !hasVisibleItem);
        });

        if (isExpanded) {
          if (btnText) btnText.innerText = "Mostrar Menos";
          if (btn) btn.classList.add('active');
        } else {
          if (btnText) btnText.innerText = "Mostrar Tudo";
          if (btn) btn.classList.remove('active');
        }
      }

      const newBtn = btn.cloneNode(true);
      btn.parentNode.replaceChild(newBtn, btn);
      btn = newBtn;
      btnText = btn.querySelector('#btnText');

      if (currentCategory !== 'announced' && currentCategory !== 'watching' && totalItemCount > limit) {
        btn.style.display = 'flex';
        updateVisibility();
      } else {
        btn.style.display = 'none';
        isExpanded = true;
        updateVisibility();
      }

      btn.addEventListener('click', function() {
        isExpanded = !isExpanded;

        try {
          sessionStorage.setItem(expandedKey, isExpanded);
          localStorage.setItem(expandedKey, isExpanded);
        } catch(e) {}

        if (!isExpanded) {
          const btnRectBefore = btn.getBoundingClientRect().top;

          const htmlEl = document.documentElement;
          const bodyEl = document.body;
          const prevBehaviorHtml = htmlEl.style.scrollBehavior;
          const prevBehaviorBody = bodyEl.style.scrollBehavior;
          htmlEl.style.scrollBehavior = 'auto';
          bodyEl.style.scrollBehavior = 'auto';

          updateVisibility();

          requestAnimationFrame(() => {
            const btnRectAfter = btn.getBoundingClientRect().top;
            const delta = btnRectAfter - btnRectBefore;
            if (delta !== 0) {
              window.scrollBy(0, delta);
            }
            htmlEl.style.scrollBehavior = prevBehaviorHtml || '';
            bodyEl.style.scrollBehavior = prevBehaviorBody || '';
          });
        } else {
          updateVisibility();
        }
      });

      window.triggerExpand = function() {
        return new Promise((resolve) => {
          if (!isExpanded) {
            isExpanded = true;
            
            try {
              sessionStorage.setItem(expandedKey, isExpanded);
              localStorage.setItem(expandedKey, isExpanded);
            } catch(e) {}
            
            updateVisibility();
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          } else {
            resolve();
          }
        });
      }
    }

    let __scrollTimeoutId = null;

    function attachInternalLinks() {
      const internalLinks = document.querySelectorAll('a[href^="#"]');
      internalLinks.forEach(link => {
        if (link.dataset._internalAttached === '1') return;
        link.dataset._internalAttached = '1';

        link.addEventListener('click', function(e) {
          e.preventDefault();
          e.stopPropagation();
          const targetId = this.getAttribute('href').substring(1);
          if (!targetId) return;
          const targetEl = document.getElementById(targetId);
          if (!targetEl) return;

          if (__scrollTimeoutId) {
            clearTimeout(__scrollTimeoutId);
            __scrollTimeoutId = null;
          }

          const isHidden = targetEl.classList.contains('hidden-item') || getComputedStyle(targetEl).display === 'none';
          if (isHidden) {
            if (typeof window.triggerExpand === 'function') {
              window.triggerExpand().then(() => {
                __scrollTimeoutId = setTimeout(() => {
                  scrollToElement(targetEl);
                  __scrollTimeoutId = null;
                }, 60);
              });
            } else {
              __scrollTimeoutId = setTimeout(() => {
                scrollToElement(targetEl);
                __scrollTimeoutId = null;
              }, 60);
            }
          } else {
            __scrollTimeoutId = setTimeout(() => {
              scrollToElement(targetEl);
              __scrollTimeoutId = null;
            }, 10);
          }
        });
      });
    }

    let __mobileTargetScrollToken = 0;
    let __mobileOriginalScrollBehavior = null;

    function scrollToElementMobile(targetId) {
      if (!targetId) return;

      const token = ++__mobileTargetScrollToken;
      const htmlEl = document.documentElement;
      const bodyEl = document.body;

      // Guarda os valores originais somente no começo da primeira
      // navegação. Se outro clique substituir o anterior, ele reaproveita
      // o mesmo estado e apenas o salto mais recente pode restaurá-lo.
      if (!__mobileOriginalScrollBehavior) {
        __mobileOriginalScrollBehavior = {
          html: htmlEl.style.scrollBehavior,
          body: bodyEl.style.scrollBehavior,
        };
      }
      htmlEl.style.scrollBehavior = 'auto';
      bodyEl.style.scrollBehavior = 'auto';

      let highlighted = false;

      const centerCurrentTarget = () => {
        if (token !== __mobileTargetScrollToken) return false;

        // Busca de novo em TODA correção. O render do progresso, a troca
        // de categoria ou o calendário podem substituir o elemento no
        // DOM depois do primeiro scroll; usar a referência antiga era a
        // principal causa do salto parar no começo da lista no celular.
        const currentTarget = document.getElementById(targetId);
        if (!currentTarget || !currentTarget.isConnected) return false;
        if (bodyEl.style.position === 'fixed') {
          releaseBodyScrollForNavigation();
        }

        const style = getComputedStyle(currentTarget);
        if (style.display === 'none' || style.visibility === 'hidden') return false;

        const rect = currentTarget.getBoundingClientRect();
        if (!rect.height) return false;

        const visualViewport = window.visualViewport;
        const viewportCenter = visualViewport
          ? visualViewport.offsetTop + visualViewport.height / 2
          : (window.innerHeight || htmlEl.clientHeight) / 2;
        const delta = rect.top + rect.height / 2 - viewportCenter;
        const currentY = window.scrollY || window.pageYOffset || 0;
        // Em alguns navegadores mobile, html.scrollHeight ainda retorna
        // só a altura da tela logo após o body sair de position:fixed,
        // mesmo com a lista inteira já renderizada. Como o valor anterior
        // era usado para limitar o destino, ele virava maxY=0 e prendia o
        // salto exatamente no card 01 (o comportamento visto no vídeo).
        const fullScrollHeight = Math.max(
          htmlEl.scrollHeight || 0,
          bodyEl.scrollHeight || 0,
          document.scrollingElement ? document.scrollingElement.scrollHeight || 0 : 0
        );
        const maxY = Math.max(0, fullScrollHeight - (visualViewport ? visualViewport.height : window.innerHeight));
        const destination = Math.max(0, Math.min(maxY, currentY + delta));

        // Os dois caminhos juntos cobrem Chrome/Android e Safari/iOS,
        // inclusive logo depois de liberar um body que estava fixed.
        currentTarget.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
        // Se a altura total ainda estiver temporariamente incorreta, não
        // desfaz o scrollIntoView nativo mandando a página de volta a 0.
        if (maxY > 0) {
          if (document.scrollingElement) document.scrollingElement.scrollTop = destination;
          window.scrollTo({ top: destination, left: 0, behavior: 'auto' });
        }

        if (!highlighted) {
          highlighted = true;
          document.querySelectorAll('.highlight-active').forEach(el => el.classList.remove('highlight-active'));
          currentTarget.classList.add('highlight-active');
          setTimeout(() => {
            const latestTarget = document.getElementById(targetId);
            if (latestTarget) latestTarget.classList.remove('highlight-active');
          }, 3000);
        }
        return true;
      };

      // A primeira tentativa acontece já; as seguintes cobrem o fim da
      // animação do drawer/lightbox, expansão de "Mostrar Tudo", carga de
      // imagens e qualquer render tardio que troque o próprio card.
      const correctionDelays = [0, 40, 100, 180, 320, 520, 800, 1200, 1700];
      correctionDelays.forEach((delay, index) => {
        setTimeout(() => {
          if (token !== __mobileTargetScrollToken) return;
          requestAnimationFrame(() => {
            if (token !== __mobileTargetScrollToken) return;
            centerCurrentTarget();

            if (index === correctionDelays.length - 1 && __mobileOriginalScrollBehavior) {
              htmlEl.style.scrollBehavior = __mobileOriginalScrollBehavior.html;
              bodyEl.style.scrollBehavior = __mobileOriginalScrollBehavior.body;
              __mobileOriginalScrollBehavior = null;
            }
          });
        }, delay);
      });
    }

    function scrollToElement(targetEl) {
      // Busca, tags e calendário usam o mesmo caminho estável em qualquer
      // tela. Passar o ID permite sobreviver a re-renders da lista.
      if (targetEl && targetEl.id) {
        scrollToElementMobile(targetEl && targetEl.id);
        return;
      }

      // No mobile, o clique num resultado de busca costuma disparar várias
      // mudanças de layout ao mesmo tempo (fecha o drawer = tira o
      // position:fixed do body, às vezes troca de categoria = re-renderiza
      // a lista inteira, imagens carregando...). Se o navegador decidir
      // "corrigir" a posição de rolagem sozinho durante esse instante (ex.:
      // scroll anchoring, ou o reflow de tirar o position:fixed), essa
      // correção também herda o "scroll-behavior: smooth" global do CSS e
      // acaba brigando, quadro a quadro, com o scrollIntoView que pedimos
      // abaixo — o resultado, às vezes, é o clique simplesmente "não levar
      // pro card". Travar o scroll-behavior em "auto" durante essa janela
      // faz qualquer ajuste do navegador acontecer na hora (sem animação),
      // sobrando só a nossa rolagem pra realmente animar.
      const htmlEl = document.documentElement;
      const bodyEl = document.body;
      const prevHtmlBehavior = htmlEl.style.scrollBehavior;
      const prevBodyBehavior = bodyEl.style.scrollBehavior;
      htmlEl.style.scrollBehavior = 'auto';
      bodyEl.style.scrollBehavior = 'auto';
      const restoreScrollBehavior = () => {
        htmlEl.style.scrollBehavior = prevHtmlBehavior;
        bodyEl.style.scrollBehavior = prevBodyBehavior;
      };

      const targetCenterOffset = () => {
        const rect = targetEl.getBoundingClientRect();
        const viewportH = window.innerHeight || document.documentElement.clientHeight;
        return (rect.top + rect.height / 2) - (viewportH / 2);
      };

      // Não basta o card estar apenas visível: no mobile isso podia deixar
      // o anime encostado no topo/rodapé da tela e parecer que o salto foi
      // para o item errado. Considera concluído somente quando o CENTRO do
      // card coincide com o centro útil da tela (com pequena tolerância).
      const isLandedOnTarget = () => Math.abs(targetCenterOffset()) <= 18;

      const centerTarget = (behavior) => {
        const delta = targetCenterOffset();
        window.scrollTo({
          top: Math.max(0, (window.scrollY || window.pageYOffset || 0) + delta),
          behavior,
        });
      };

      centerTarget('smooth');

      // Assim como em restoreScrollPosition(), uma checagem única não basta
      // aqui: clicar num resultado de busca pode trocar de categoria E
      // expandir a lista inteira de uma vez (triggerExpand), revelando
      // dezenas de cards com pôsteres carregando de forma assíncrona.
      // Como a página desliga o "overflow-anchor" (ver comentário em
      // html,body no <style>, feito pra evitar OUTRO bug de scroll), o
      // navegador não recompensa sozinho a altura que essas imagens vão
      // adicionando acima/abaixo do card enquanto a rolagem suave ainda
      // está em andamento — então uma única correção aos 550ms quase
      // sempre chega cedo demais (ou tarde demais) e o card acaba saindo
      // do lugar de novo logo depois, sem mais nenhuma correção. Por
      // isso, em vez de checar uma vez, repete a correção por um tempo
      // e também re-corrige quando cada imagem pendente termina de
      // carregar (mesma lógica de restoreScrollPosition()).
      let __landAttempts = 0;
      const __maxLandAttempts = 20; // ~4s de correções (200ms cada)
      const __landIntervalId = setInterval(() => {
        __landAttempts++;
        if (!document.body.contains(targetEl)) {
          clearInterval(__landIntervalId);
          restoreScrollBehavior();
          return;
        }
        if (!isLandedOnTarget()) {
          centerTarget('auto');
        } else if (__landAttempts > 3) {
          // Já estabilizado por algumas checagens seguidas: encerra cedo.
          clearInterval(__landIntervalId);
          restoreScrollBehavior();
          return;
        }
        if (__landAttempts >= __maxLandAttempts) {
          clearInterval(__landIntervalId);
          restoreScrollBehavior();
        }
      }, 200);

      // Também recorrige quando as imagens ainda pendentes na lista
      // terminarem de carregar, já que é isso que mais desloca o card.
      const __pendingImgs = Array.from(document.querySelectorAll('#animeRankingList img'))
        .filter(img => !img.complete);
      if (__pendingImgs.length) {
        let __remaining = __pendingImgs.length;
        const __onImgDone = () => {
          __remaining--;
          if (document.body.contains(targetEl) && !isLandedOnTarget()) {
            centerTarget('auto');
          }
          if (__remaining <= 0) {
            clearInterval(__landIntervalId);
            restoreScrollBehavior();
          }
        };
        __pendingImgs.forEach(img => {
          img.addEventListener('load', __onImgDone, { once: true });
          img.addEventListener('error', __onImgDone, { once: true });
        });
      }

      document.querySelectorAll('.highlight-active').forEach(el => el.classList.remove('highlight-active'));        
      setTimeout(() => {
        targetEl.classList.add('highlight-active');
        const removeHighlight = () => {
          targetEl.classList.remove('highlight-active');
          targetEl.removeEventListener('mouseenter', removeHighlight);
        };
        targetEl.addEventListener('mouseenter', removeHighlight);
        setTimeout(() => {
          if (targetEl.classList.contains('highlight-active')) removeHighlight();
        }, 3000); 
      }, 500); 
    }

    // Troca de categoria (se preciso) e rola/realça o card de um anime
    // específico. Usado pela busca e pelas tags clicáveis do lightbox.
    function navigateToAnimeInCategory(targetId, targetCategory) {
      if (!targetId || !targetCategory) return;

      // Se a busca ou uma tag for usada enquanto o calendário está
      // aberto, fecha primeiro esse modo. O calendário aplica
      // display:none ao #rankingContainer; sem desligá-lo, a categoria
      // mudava corretamente, mas a lista do anime continuava invisível.
      if (window.__isReleaseCalendarMode && window.__isReleaseCalendarMode()) {
        window.__setReleaseCalendarMode(false, { keepScroll: true });
      }

      releaseBodyScrollForNavigation();

      // Encontra somente o card da lista principal. Usar apenas
      // document.getElementById podia selecionar uma cópia temporária de
      // outro componente quando o drawer/calendário ainda estava saindo.
      const findMainListTarget = () => {
        const rankingList = document.getElementById('animeRankingList');
        if (!rankingList) return null;
        return Array.from(rankingList.querySelectorAll('.anime-item'))
          .find(item => item.id === targetId) || null;
      };

      const forceRevealMainList = () => {
        const rankingList = document.getElementById('animeRankingList');
        if (!rankingList) return;
        rankingList.querySelectorAll('.anime-item.hidden-item, .season-header.hidden-item')
          .forEach(item => item.classList.remove('hidden-item'));
      };

      // Tenta achar o card algumas vezes antes de desistir: no mobile,
      // trocar de categoria (render() inteiro) e fechar o drawer podem
      // competir pelo mesmo frame, e o card às vezes ainda não está no DOM
      // no primeiro requestAnimationFrame — antes isso fazia a busca
      // simplesmente não levar a lugar nenhum, sem nenhum aviso. Insistindo
      // por um tempinho cobre esse caso sem atrasar o caminho normal (acha
      // de primeira na grande maioria das vezes).
      let requestedMissingExpansion = false;
      const findAndJump = (attemptsLeft) => {
        const targetEl = findMainListTarget();
        if (!targetEl) {
          if (!requestedMissingExpansion && typeof window.triggerExpand === 'function') {
            requestedMissingExpansion = true;
            window.triggerExpand().then(() => findAndJump(attemptsLeft));
            return;
          }
          if (attemptsLeft > 0) setTimeout(() => findAndJump(attemptsLeft - 1), 80);
          return;
        }
        if (typeof window.triggerExpand === 'function') {
          window.triggerExpand().then(() => {
            // Garantia adicional: mesmo que o estado interno do botão
            // "Mostrar Tudo" ainda esteja sendo atualizado, nenhum card
            // continua display:none antes de medirmos a posição.
            forceRevealMainList();
            releaseBodyScrollForNavigation();
            requestAnimationFrame(() => requestAnimationFrame(() => {
              scrollToElementMobile(targetId);
            }));
          });
        } else {
          forceRevealMainList();
          releaseBodyScrollForNavigation();
          requestAnimationFrame(() => requestAnimationFrame(() => {
            scrollToElementMobile(targetId);
          }));
        }
      };

      const jumpTo = () => {
        requestAnimationFrame(() => findAndJump(6));
      };

      if (currentCategory !== targetCategory) {
        currentCategory = targetCategory;
        render();
        jumpTo();
      } else {
        jumpTo();
      }
    }

    // Peak Episodes tem entradas próprias (ex.: "mha" e "mha-2") que podem
    // pertencer ao mesmo anime. As tags do poster lightbox guardam o ID do
    // episódio; portanto, a navegação deve localizar o índice desse ID em
    // favoriteEpisodesData e rolar até aquele card específico, não até o
    // anime relacionado.
    function navigateToFavoriteEpisodeIndex(index) {
      if (!Number.isInteger(index) || index < 0) return;
      releaseBodyScrollForNavigation();
      if (currentCategory !== 'favEpisodes') {
        currentCategory = 'favEpisodes';
        render();
      }
      const reveal = typeof window.triggerExpand === 'function'
        ? Promise.resolve(window.triggerExpand())
        : Promise.resolve();
      reveal.then(() => {
        const findAndScroll = (attemptsLeft) => {
          const list = document.getElementById('animeRankingList');
          const card = list && list.querySelector(`.fav-ep-card[data-fav-ep-index="${index}"]`);
          if (card) {
            card.classList.remove('hidden-item');
            releaseBodyScrollForNavigation();
            requestAnimationFrame(() => {
              card.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
              document.querySelectorAll('.highlight-active').forEach(el => el.classList.remove('highlight-active'));
              card.classList.add('highlight-active');
              setTimeout(() => card.classList.remove('highlight-active'), 3000);
            });
            return;
          }
          if (attemptsLeft > 0) setTimeout(() => findAndScroll(attemptsLeft - 1), 80);
        };
        findAndScroll(18);
      });
    }

    function navigateToFavoriteEpisodeById(episodeId) {
      if (episodeId == null || typeof favoriteEpisodesData === 'undefined' || !Array.isArray(favoriteEpisodesData)) return;
      const wantedId = String(episodeId);
      const index = favoriteEpisodesData.findIndex(entry => entry && String(entry.id) === wantedId);
      if (index !== -1) navigateToFavoriteEpisodeIndex(index);
    }

    let __searchMarqueeInitialized = false;
    function initSearchMarquee() {
      if (__searchMarqueeInitialized) return;
      __searchMarqueeInitialized = true;
      const rowRight = document.getElementById('searchMarqueeRight');
      const rowLeft = document.getElementById('searchMarqueeLeft');
      const rowRight2 = document.getElementById('searchMarqueeRight2');
      if (!rowRight || !rowLeft || !rowRight2) return;

      const pool = [...animeData, ...watchingData, ...planToWatchData]
        .filter(a => a && a.img);

      if (!pool.length) return;

      // Mesma lógica de assets/<pasta>-search/ usada nos cards de resultado
      // de busca (16:9), pra intercalar esses thumbs no carrossel também.
      function marqueeThumbSrc(originalPath) {
        if (!originalPath) return originalPath;
        const path = String(originalPath);
        const filename = path.split('/').pop();
        let baseFolder = 'assets/images/myranks-images';
        let folder = 'myranks-search';
        if (path.startsWith('assets/images/watchingnow-images/watchingnow/')) { baseFolder = 'assets/images/watchingnow-images'; folder = 'watchingnow-search'; }
        else if (path.startsWith('assets/images/plantowatch-images/plantowatch/')) { baseFolder = 'assets/images/plantowatch-images'; folder = 'plantowatch-search'; }
        return `${baseFolder}/${folder}/${filename}`;
      }

      // Embaralha uma cópia do pool pra cada fileira, sem mutar os dados originais.
      function shuffled(list) {
        const arr = list.slice();
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
      }

      // Pega itens suficientes pra preencher a largura + duplica pra dar loop
      // infinito sem costura (a animação anda exatamente 50% da trilha).
      // De vez em quando entra um thumb 16:9 (mesmo estilo dos cards de
      // busca) no meio dos pôsteres normais, pra variar o carrossel.
      function buildRow(container, list, count) {
        const picks = shuffled(list).slice(0, count);
        const doubled = [...picks, ...picks];
        container.innerHTML = doubled
          .map((a, i) => {
            const isWide = i % 3 === 1;
            const cls = isWide ? 'search-marquee-poster search-marquee-poster--wide' : 'search-marquee-poster';
            const src = isWide ? marqueeThumbSrc(a.img) : a.img;
            return `<img class="${cls}" src="${src}" alt="" loading="lazy" decoding="async" fetchpriority="low">`;
          })
          .join('');
      }

      // No celular, 3 fileiras x 28 imagens (14 duplicadas pro loop) é
      // muito pra decodificar e animar de uma vez — usa bem menos.
      const __marqueeMobile = window.matchMedia('(max-width: 760px)').matches;
      const COUNT = Math.min(__marqueeMobile ? 6 : 14, pool.length);
      buildRow(rowRight, pool, COUNT);
      buildRow(rowLeft, pool, COUNT);
      buildRow(rowRight2, pool, COUNT);

    }

    function initSearch() {
      const searchPanelEl = document.querySelector('.search-panel-live');
      const searchBoxDrawer = document.getElementById('searchBoxDrawer');
      const searchInput = document.getElementById('searchDrawerInput');
      const searchResults = document.getElementById('searchDrawerResults');
      const searchClearBtn = document.getElementById('searchClearBtn');
      if (!searchInput || !searchResults) return;

      // Existe uma função escapeHtml em outro escopo do arquivo (fora do
      // alcance daqui), então precisamos da nossa própria cópia local.
      // Sem isso, renderEntries() quebra com "escapeHtml is not defined"
      // sempre que a busca não encontra nada, o que impede o innerHTML de
      // ser atualizado e deixa o card antigo "grudado" na tela, agora
      // dentro do container com a classe .is-empty-state (display:flex),
      // o que espreme o card e o cabeçalho lado a lado — esse é o bug do
      // card indo pro canto e do "GLOBAL RANKING" descendo pra esquerda.
      function escapeHtml(str) {
        return String(str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      }

      // Só troca o carrossel pelos cards de resultado depois desse número
      // de caracteres digitados (contando espaços nas pontas fora).
      const MIN_QUERY_LENGTH = 4;

      // Índice de busca combinando todas as fontes de dados. Um mesmo id pode
      // existir em mais de uma fonte (ex: uma temporada no watching e o anime
      // também rankeado no all anime) — nesse caso as duas entradas aparecem,
      // só evitamos duplicata dentro da mesma fonte.
      const searchIndex = [];
      const seenKeys = new Set();
      function addToIndex(list, tag) {
        list.forEach(anime => {
          const key = (tag || 'all') + '::' + anime.id;
          if (seenKeys.has(key)) return;
          seenKeys.add(key);
          searchIndex.push({ anime, tag });
        });
      }
      addToIndex(watchingData, 'watching');
      addToIndex(planToWatchData, 'plan');
      // Upcoming Animes também participa da busca e mantém sua própria categoria
      // para que clicar no resultado abra a lista correta.
      addToIndex(upcomingAnimeData, 'upcoming');
      addToIndex(animeData, null);
      // True Characters (trueCharactersData) usa os mesmos nomes de campo
      // do "all animes" (id/img/title/info), então entra direto no índice
      // sem precisar de mapeamento — só a tag 'trueCharacters' muda pra
      // cair na seção própria em groupEntriesIntoSections() e navegar
      // pra categoria certa em categoryForResult().
      if (typeof trueCharactersData !== 'undefined') {
        addToIndex(trueCharactersData, 'trueCharacters');
      }
      // Season & Movie Ranks são entradas independentes, mas usam os mesmos
      // campos base (id/img/title/info) que os demais cards de ranking.
      if (typeof seasonRanksData !== 'undefined') {
        if (!UNAVAILABLE_MODES.has('seasonRanks')) addToIndex(seasonRanksData, 'seasonRanks');
      }
      // Peak Episodes (favoriteEpisodesData) usa nomes de campo diferentes
      // (anime/episodeLabel em vez de title/info) — mapeia pros nomes que
      // o resto da busca espera. Aqui o "title" (linha principal do card
      // de resultado) vira o episódio (ep.episodeLabel) e o "subtitle"
      // (linha de baixo) vira o nome do anime (ep.anime) — o oposto do
      // que os outros cards de busca fazem, já que aqui o que importa é
      // o episódio, não a série. "searchText" combina os dois pra
      // continuar achando o resultado buscando tanto pelo nome do anime
      // quanto pelo nome/número do episódio. "peakRank" é a posição do
      // episódio dentro do próprio ranking de Peak Episodes (considerando
      // empate de nota, igual ao "#N" mostrado no card) — nada a ver com
      // a posição do anime no Global Ranking (mesmo id pode coincidir
      // entre as duas listas, ex: "re-zero" existe nas duas).
      if (typeof favoriteEpisodesData !== 'undefined') {
        const favEpRanks = (typeof computeFavEpisodeRanks === 'function')
          ? computeFavEpisodeRanks(favoriteEpisodesData)
          : [];
        const favEpSearchData = favoriteEpisodesData.map((ep, idx) => ({
          id: ep.id,
          // No info.js, "anime" guarda o episódio e "episodeLabel" guarda o nome do anime.
          title: ep.anime,
          subtitle: ep.episodeLabel,
          searchText: `${ep.anime || ''} ${ep.episodeLabel || ''}`,
          img: ep.img,
          images: Array.isArray(ep.images) && ep.images.length ? ep.images : (ep.img ? [ep.img] : []),
          peakRank: favEpRanks[idx] != null ? favEpRanks[idx] : (idx + 1),
          animeId: ep.animeId || ep.id,
          favEpIndex: idx
        }));
        addToIndex(favEpSearchData, 'favep');
      }

      // Mapa id -> posição no ranking geral (1-based), na ordem de animeData,
      // usado só pra prefixar "#N " nos resultados da seção "Global Ranking".
      const globalRankById = new Map();
      animeData.forEach((anime, idx) => {
        if (!globalRankById.has(anime.id)) globalRankById.set(anime.id, idx + 1);
      });

      // Mesma ideia, mas pra True Characters — mapa próprio (em vez de
      // reaproveitar globalRankById) porque alguns ids colidem entre as
      // duas listas (ex: "shadow" existe tanto no anime "The Eminence in
      // Shadow" quanto no personagem Cid Kagenou), e usar o mesmo mapa
      // faria o personagem herdar por engano a posição do anime.
      const trueCharRankById = new Map();
      if (typeof trueCharactersData !== 'undefined') {
        trueCharactersData.forEach((c, idx) => {
          if (!trueCharRankById.has(c.id)) trueCharRankById.set(c.id, idx + 1);
        });
      }
      const seasonRankById = new Map();
      if (typeof seasonRanksData !== 'undefined') {
        seasonRanksData.forEach((item, idx) => {
          if (!seasonRankById.has(item.id)) seasonRankById.set(item.id, idx + 1);
        });
      }

      // Posições usadas no canto direito dos cards da busca. Mantemos o
      // próprio objeto como chave para diferenciar animes que aparecem em
      // mais de uma lista com o mesmo id.
      const searchSourceRankMaps = {
        watching: new Map(watchingData.map((anime, idx) => [anime, idx + 1])),
        plan: new Map(planToWatchData.map((anime, idx) => [anime, idx + 1])),
        upcoming: new Map(upcomingAnimeData.map((anime, idx) => [anime, idx + 1])),
        seasonRanks: new Map((typeof seasonRanksData !== 'undefined' ? seasonRanksData : []).map((anime, idx) => [anime, idx + 1]))
      };
      const searchCategoryRankMaps = new Map();
      [
        'romance', 'isekai', 'sports', 'mecha',
        'incomplete', 'announced', 'upcoming', 'seasonRanks'
      ].forEach(category => {
        searchCategoryRankMaps.set(
          category,
          new Map(getFilteredData(category).map((anime, idx) => [anime, idx + 1]))
        );
      });

      function buildSearchRankHtml(entry) {
        // Watching Now e Plan to Watch: sem número de posição (01, 02, 03...).
        if (entry.tag === 'watching' || entry.tag === 'plan') return '';
        let rank = null;
        let usesHash = true;

        if (entry.tag === 'favep') {
          rank = entry.anime.peakRank;
        } else if (entry.tag === 'trueCharacters') {
          rank = trueCharRankById.get(entry.anime.id);
        } else if (entry.tag === 'seasonRanks') {
          rank = seasonRankById.get(entry.anime.id);
        } else if (entry.tag === 'upcoming') {
          rank = searchSourceRankMaps.upcoming.get(entry.anime);
          usesHash = false;
        } else if (entry.forcedCategory && searchCategoryRankMaps.has(entry.forcedCategory)) {
          rank = searchCategoryRankMaps.get(entry.forcedCategory).get(entry.anime);
          usesHash = !['incomplete', 'announced'].includes(entry.forcedCategory);
        } else if (entry.tag === 'watching' || entry.tag === 'plan') {
          rank = searchSourceRankMaps[entry.tag].get(entry.anime);
          usesHash = false;
        } else {
          rank = globalRankById.get(entry.anime.id);
        }

        if (rank == null) return '';
        const rankText = String(rank).padStart(2, '0');
        const colorClass = usesHash ? searchRankBadgeClass(rank) : ' rank-plain';
        return `<span class="search-result-rank${colorClass}">${usesHash ? '#' : ''}${rankText}</span>`;
      }

      function normalize(str) {
        return String(str || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim();
      }

      // ── Busca "tolerante": não exige o título exato ──
      // Distância de Levenshtein simples (número mínimo de
      // inserções/remoções/trocas pra transformar uma string na outra),
      // usada abaixo pra aceitar pequenos erros de digitação.
      function levenshtein(a, b) {
        const al = a.length, bl = b.length;
        if (al === 0) return bl;
        if (bl === 0) return al;
        const dp = new Array(bl + 1);
        for (let j = 0; j <= bl; j++) dp[j] = j;
        for (let i = 1; i <= al; i++) {
          let prev = dp[0];
          dp[0] = i;
          for (let j = 1; j <= bl; j++) {
            const temp = dp[j];
            dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
            prev = temp;
          }
        }
        return dp[bl];
      }

      // Dá uma nota pro quão bem "query" combina com "title": aceita as
      // palavras em qualquer ordem, palavras parciais/abreviadas (ex:
      // "jujutsu k" acha "Jujutsu Kaisen") e pequenos erros de digitação
      // (ex: "wistoia" ainda acha "Wistoria"). Quanto maior a nota,
      // melhor o match; 0 significa "não bate".
      function fuzzyMatchScore(query, title) {
        const q = normalize(query);
        const t = normalize(title);
        if (!q) return 0;

        // Match direto (substring do título inteiro) continua sendo o
        // melhor resultado possível — mantém a busca "clássica" funcionando.
        if (t.includes(q)) {
          return t.startsWith(q) ? 1000 : 700;
        }

        const qTokens = q.split(/\s+/).filter(Boolean);
        const tTokens = t.split(/[\s:.,\-!?'"()]+/).filter(Boolean);
        if (!qTokens.length || !tTokens.length) return 0;

        let matchedTokens = 0;
        let penalty = 0;
        qTokens.forEach(qt => {
          let bestRatio = -1;
          tTokens.forEach(tt => {
            // Match exato do token inteiro sempre conta como perfeito.
            if (tt === qt) {
              if (bestRatio < 1) bestRatio = 1;
              return;
            }
            // "Contém"/prefixo só conta como match forte quando a palavra
            // digitada tem tamanho razoável (>=4). Sem esse mínimo,
            // partículas curtas tipo "no", "de", "to", "wa" combinavam
            // com qualquer palavra que as contivesse e infestavam a
            // busca de falsos positivos (ex: "shingeki no kyojin"
            // achando "Food Wars! Shokugeki no Soma" só pelo "no").
            if (qt.length >= 4 && (tt.includes(qt) || (tt.length >= 4 && qt.startsWith(tt)))) {
              if (bestRatio < 0.95) bestRatio = 0.95;
              return;
            }
            // Senão, tolera erro de digitação proporcional ao tamanho da
            // palavra (palavras curtas toleram menos erro, e o limiar
            // geral ficou mais rígido pra não deixar match fraco contar
            // como "cobertura" da query).
            const maxLen = Math.max(qt.length, tt.length);
            const dist = levenshtein(qt, tt);
            const ratio = 1 - dist / maxLen;
            const threshold = qt.length <= 3 ? 0.8 : 0.65;
            if (ratio >= threshold && ratio > bestRatio) bestRatio = ratio;
          });
          if (bestRatio >= 0) {
            matchedTokens++;
            penalty += (1 - bestRatio);
          }
        });

        // Exige que a maioria das palavras digitadas tenha achado par —
        // evita, por ex, "one two three" combinar com qualquer título só
        // porque uma palavra qualquer bateu por acaso. Pra queries com 3+
        // palavras a exigência é mais rígida (0.8) porque títulos/nomes
        // MAL longos têm muitas palavras — sem isso, 2 matches de 3+
        // palavras (uma delas uma partícula curta tipo "no") já passava.
        const coverage = matchedTokens / qTokens.length;
        const minCoverage = qTokens.length <= 1 ? 1 : (qTokens.length === 2 ? 0.75 : 0.8);
        if (coverage < minCoverage) return 0;

        return Math.round(coverage * 500 - penalty * 40);
      }

      // ── Nomes alternativos na busca ──
      // Permite achar um anime por outro nome (ex: "Attack on Titan" ->
      // "Shingeki no Kyojin"). Fontes, da mais precisa à menos:
      //  1. "aliases" nos dados (opcional, manual): aliases: ['SNK', 'AoT']
      //     (ou uma string só). Sempre tem prioridade e funciona offline.
      //  2. Nomes do MyAnimeList via Jikan, baixados em segundo plano:
      //     - animes com "malUrl" (Watching/Plan): pelo ID exato;
      //     - os demais: busca pelo título, aceita o resultado SÓ se algum
      //       nome dele bater com o título local (evita associar errado).
      // O resultado fica em cache (localStorage) por 90 dias, então o custo
      // de rede é só na primeira vez. Pra desligar a parte automática,
      // troque ALT_TITLES_AUTO_FETCH por false.
      const ALT_TITLES_AUTO_FETCH = true;
      const ALT_TITLES_CACHE_KEY = 'myhtml_alt_titles_v1';
      const ALT_TITLES_TTL_MS = 90 * 24 * 60 * 60 * 1000;
      const ALT_TITLES_MISS_TTL_MS = 14 * 24 * 60 * 60 * 1000; // não achou: tenta de novo em 14 dias
      const ALT_TITLES_CRAWL_BUDGET = 30;  // chamadas/min do segundo plano (sobra margem pra nota)
      const ALT_TITLES_MAX_PER_ANIME = 10;

      let altTitlesCache = (function () {
        try {
          const parsed = JSON.parse(localStorage.getItem(ALT_TITLES_CACHE_KEY) || '{}');
          return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
        } catch (e) {
          return {};
        }
      })();
      let altTitlesSaveTimer = null;
      function saveAltTitlesCacheSoon() {
        clearTimeout(altTitlesSaveTimer);
        altTitlesSaveTimer = setTimeout(() => {
          try { localStorage.setItem(ALT_TITLES_CACHE_KEY, JSON.stringify(altTitlesCache)); } catch (e) {}
        }, 1000);
      }

      function altTitleKey(anime) {
        return normalize(anime && anime.title);
      }

      function manualAliasesOf(anime) {
        const a = anime && anime.aliases;
        if (Array.isArray(a)) return a.filter(x => typeof x === 'string' && x.trim());
        return (typeof a === 'string' && a.trim()) ? [a] : [];
      }

      // Peak Episodes: o card é de um episódio, mas quem tem os nomes
      // alternativos (japonês/romaji etc.) é o ANIME dele. Acha a entrada do
      // anime no índice (pelo id; se não achar, pelo nome) e reaproveita os
      // nomes dela. Sem anime correspondente, usa o cache pelo nome do anime
      // (preenchido pelo segundo plano — ver runAltTitlesCrawl).
      let favEpAltSourceById = null;
      let favEpAltSourceByTitle = null;
      function favEpAltSourceFor(epAnime) {
        if (!favEpAltSourceById) {
          favEpAltSourceById = new Map();
          favEpAltSourceByTitle = new Map();
          const pref = { null: 0, watching: 1, plan: 2 };
          searchIndex
            .filter(e => e.tag !== 'favep' && e.tag !== 'trueCharacters' && e.tag !== 'seasonRanks')
            .sort((a, b) => (pref[a.tag] ?? 3) - (pref[b.tag] ?? 3))
            .forEach(e => {
              if (!favEpAltSourceById.has(e.anime.id)) favEpAltSourceById.set(e.anime.id, e);
              const k = normalize(e.anime.title);
              if (k && !favEpAltSourceByTitle.has(k)) favEpAltSourceByTitle.set(k, e);
            });
        }
        return favEpAltSourceById.get(epAnime.animeId || epAnime.id)
          || favEpAltSourceById.get(epAnime.id)
          || favEpAltSourceByTitle.get(normalize(epAnime.subtitle))
          || null;
      }

      function altNamesFor(entry) {
        if (!entry) return [];
        if (entry.tag === 'favep') {
          const src = favEpAltSourceFor(entry.anime);
          if (src) {
            // Inclui também o nome do MyAnimeList (malName) do anime de origem,
            // senão buscar pelo nome em japonês não achava o episódio.
            const jp = firstMalNameOf(src.anime);
            const names = altNamesFor(src);
            return jp ? [jp].concat(names) : names;
          }
          const cachedByName = altTitlesCache[normalize(entry.anime.subtitle)];
          return (cachedByName && Array.isArray(cachedByName.t)) ? cachedByName.t : [];
        }
        const manual = manualAliasesOf(entry.anime);
        if (entry.tag === 'trueCharacters' || entry.tag === 'seasonRanks') return manual; // listas independentes: só aliases manuais
        const cached = altTitlesCache[altTitleKey(entry.anime)];
        return (cached && Array.isArray(cached.t) && cached.t.length) ? manual.concat(cached.t) : manual;
      }

      // Todos os nomes que o MAL conhece pra um anime, só em alfabeto
      // latino (kanji não adianta: ninguém digita isso no teclado).
      function jikanTitlesOf(item) {
        const out = [];
        const push = t => {
          if (typeof t === 'string' && /[a-z]/.test(normalize(t))) out.push(t.trim());
        };
        if (!item) return out;

        // Jikan-Edge usa camelCase; os nomes antigos ficam como fallback
        // para manter compatibilidade com qualquer dado já em cache.
        push(item.title);
        push(item.titleEnglish || item.title_english);
        (Array.isArray(item.titles) ? item.titles : []).forEach(x => {
          if (x && x.type !== 'Japanese') push(x.title);
        });
        const synonyms = Array.isArray(item.titleSynonyms)
          ? item.titleSynonyms
          : (Array.isArray(item.title_synonyms) ? item.title_synonyms : []);
        synonyms.forEach(push);
        return out;
      }

      function cleanAltTitleList(localTitle, names) {
        const own = normalize(localTitle);
        const seen = new Set([own]);
        const out = [];
        names.forEach(name => {
          const key = normalize(name);
          if (!key || seen.has(key)) return;
          seen.add(key);
          out.push(name);
        });
        return out.slice(0, ALT_TITLES_MAX_PER_ANIME);
      }

      async function fetchAltTitlesByMalId(malId) {
        const json = await jikanGetJson(`/anime/${malId}`);
        const data = json && json.data;
        if (!data) return { names: [], score: null };
        return { names: jikanTitlesOf(data), score: (typeof data.score === 'number') ? data.score : null };
      }

      async function fetchAltTitlesBySearch(localTitle) {
        // Jikan-Edge não aceita o parâmetro `limit` nessa rota de pesquisa.
        const json = await jikanGetJson(`/anime?q=${encodeURIComponent(localTitle)}`);
        const list = json && Array.isArray(json.data) ? json.data : [];
        const lt = normalize(localTitle);
        const namesOf = item => jikanTitlesOf(item).map(normalize);
        // 1º: algum nome igual ao título local. 2º: um começa com o outro.
        const hit = list.find(item => namesOf(item).includes(lt))
          || list.find(item => namesOf(item).some(n =>
               n.length >= 4 && lt.length >= 4 && (n.startsWith(lt) || lt.startsWith(n))));
        return hit ? jikanTitlesOf(hit) : [];
      }

      let altTitlesCrawlRunning = false;
      async function runAltTitlesCrawl() {
        if (!ALT_TITLES_AUTO_FETCH || altTitlesCrawlRunning) return;
        altTitlesCrawlRunning = true;
        try {
          const seen = new Set();
          const todo = [];
          const order = { watching: 0, plan: 1 };
          searchIndex
            .filter(e => e.tag !== 'favep' && e.tag !== 'trueCharacters' && e.tag !== 'seasonRanks')
            .sort((a, b) => (order[a.tag] ?? 2) - (order[b.tag] ?? 2))
            .forEach(e => {
              const key = altTitleKey(e.anime);
              if (!key || seen.has(key)) return;
              seen.add(key);
              const cached = altTitlesCache[key];
              const ttl = cached && cached.miss ? ALT_TITLES_MISS_TTL_MS : ALT_TITLES_TTL_MS;
              if (cached && (Date.now() - cached.ts) < ttl) return;
              todo.push(e.anime);
            });

          // Peak Episodes cujo anime não está em nenhuma outra lista: busca
          // os nomes pelo título do anime (ep.anime), guardado no mesmo cache.
          searchIndex
            .filter(e => e.tag === 'favep' && !favEpAltSourceFor(e.anime))
            .forEach(e => {
              const key = normalize(e.anime.subtitle);
              if (!key || seen.has(key)) return;
              seen.add(key);
              const cached = altTitlesCache[key];
              const ttl = cached && cached.miss ? ALT_TITLES_MISS_TTL_MS : ALT_TITLES_TTL_MS;
              if (cached && (Date.now() - cached.ts) < ttl) return;
              todo.push({ title: e.anime.subtitle });
            });

          for (const anime of todo) {
            // Não atrapalha o uso normal: espera a aba ficar visível, a fila
            // de notas esvaziar e sobrar folga no limite por minuto.
            while (
              document.hidden
              || jikanForegroundPending > 0
              || jikanRequestTimes.filter(t => Date.now() - t < 60000).length >= ALT_TITLES_CRAWL_BUDGET
            ) {
              await jikanSleep(2000);
            }
            let names = [];
            const malId = extractMalId(anime.malUrl);
            if (malId) {
              const r = await queueMalFetch(() => fetchAltTitlesByMalId(malId));
              names = r.names;
              // Aproveita: a mesma resposta já traz a nota.
              if (r.score != null) setCachedMalScore(malId, r.score);
            } else {
              names = await queueMalFetch(() => fetchAltTitlesBySearch(anime.title));
            }
            const cleaned = cleanAltTitleList(anime.title, names);
            altTitlesCache[altTitleKey(anime)] = { t: cleaned, ts: Date.now(), miss: cleaned.length ? 0 : 1 };
            saveAltTitlesCacheSoon();
          }
        } catch (e) {
          // API fora do ar: para por agora; retoma na próxima vez que o site abrir.
        } finally {
          altTitlesCrawlRunning = false;
        }
      }

      if (ALT_TITLES_AUTO_FETCH) {
        // No celular (ou com economia de dados) espera bem mais antes de
        // começar, pra não disputar conexão e CPU com as capas da lista.
        // O resultado fica em cache por 90 dias, então só atrasa a 1ª vez.
        const __saveData = !!(navigator.connection && navigator.connection.saveData);
        const __altMobile = window.matchMedia('(max-width: 760px)').matches;
        const kickAltTitlesCrawl = () => {
          if (__saveData) return;
          setTimeout(runAltTitlesCrawl, __altMobile ? 60000 : 6000);
        };
        if (document.readyState === 'complete') kickAltTitlesCrawl();
        else window.addEventListener('load', kickAltTitlesCrawl, { once: true });
      }

      function categoryForResult(entry) {
        // Resultado veio de um comando de lista específica (ex: "/romance")
        // -> navega pra aquela página, não pro "all" genérico.
        if (entry.forcedCategory) return entry.forcedCategory === 'upcoming' ? 'announced' : entry.forcedCategory;
        if (entry.tag === 'watching') return 'watching';
        if (entry.tag === 'plan') return 'plan';
        if (entry.tag === 'upcoming') return 'announced';
        if (entry.tag === 'favep') return 'favEpisodes';
        if (entry.tag === 'trueCharacters') return 'trueCharacters';
        if (entry.tag === 'seasonRanks') return 'seasonRanks';
        return 'all';
      }

      // Os cards de busca usam uma pasta de assets própria, diferente da
      // pasta original de cada imagem (assets/images/myranks-images/myranks/, assets/images/watchingnow-images/watchingnow/, assets/images/plantowatch-images/plantowatch/).
      // Mantém só o nome do arquivo e troca a pasta pra assets/<pasta>-search/.
      // Barrinha de progresso "só leitura" pro card de busca (Watching Now):
      // mesma lógica de cálculo do progresso usada no card grande, mas sem
      // os botões de +/- (aqui não dá pra editar o progresso).
      function buildSearchProgressHtml(anime, color) {
        const progress = parseWatchProgress(anime);
        if (!progress) return '';
        const override = getWatchProgressOverride(anime.id);
        const colorStyle = ` style="--item-hover-color: ${color || '#2dd4bf'};"`;

        if (progress.indeterminate) {
          if (override !== null) {
            progress.cur = Math.max(0, override);
            progress.curLabel = String(progress.cur);
          }
          return `
            <div class="watch-progress search-result-progress watch-progress--indeterminate"${colorStyle}>
              <div class="watch-progress-track">
                <div class="watch-progress-fill watch-progress-fill--indeterminate"></div>
              </div>
              <span class="watch-progress-label">${progress.curLabel}/-</span>
            </div>`;
        }

        if (override !== null) {
          progress.cur = Math.max(0, Math.min(progress.tot, override));
          progress.pct = Math.max(0, Math.min(100, (progress.cur / progress.tot) * 100));
          progress.curLabel = String(progress.cur);
        }
        const seasonRel = getSeasonRelativeProgress(anime, progress.cur);
        const atMaxSearch = progress.cur >= progress.tot;
        const labelHtml = atMaxSearch
          ? 'COMPLETED'
          : (seasonRel
            ? `${seasonRel.withinCur}/${seasonRel.seasonTot}<span class="watch-progress-label-total">${progress.cur}/${progress.tot}</span>`
            : `${progress.curLabel}/${progress.tot}`);
        return `
          <div class="watch-progress search-result-progress"${colorStyle}>
            <div class="watch-progress-track">
              <div class="watch-progress-fill" style="width:${progress.pct}%;"></div>
            </div>
            <span class="watch-progress-label${atMaxSearch ? ' watch-progress-label--completed' : ''}">${labelHtml}</span>
          </div>`;
      }

      // A cada vez que um episódio de Peak Episodes aparece de novo nos
      // resultados da busca — ou seja, numa busca nova, depois de ter
      // sumido dos resultados (campo limpo, ou o usuário buscou outra
      // coisa antes) — mostra a próxima imagem da galeria dele (jjk-1,
      // depois jjk-2, depois jjk-3...), num loop. Enquanto o usuário só
      // vai completando a mesma busca (ex: "j" -> "jj" -> "jjk") e o
      // item continua aparecendo o tempo todo, a imagem NÃO muda — só
      // troca quando ele reaparece depois de ter saído da lista.
      const favEpThumbCycleIndex = new Map();
      const favEpCurrentThumbSrc = new Map();
      let favEpVisibleIdsLastRender = new Set();
      function getFavEpThumb(entry) {
        const images = entry.images && entry.images.length ? entry.images : (entry.img ? [entry.img] : []);
        if (!images.length) return entry.img || '';
        const id = entry.id;
        if (favEpVisibleIdsLastRender.has(id) && favEpCurrentThumbSrc.has(id)) {
          return favEpCurrentThumbSrc.get(id);
        }
        const cur = favEpThumbCycleIndex.has(id) ? favEpThumbCycleIndex.get(id) : 0;
        const src = images[cur % images.length];
        favEpThumbCycleIndex.set(id, cur + 1);
        favEpCurrentThumbSrc.set(id, src);
        return src;
      }

      function searchThumbSrc(originalPath) {
        if (!originalPath) return originalPath;
        const path = String(originalPath);
        // Peak Episodes (assets/images/extras/best-episodes/) e True Characters
        // (assets/images/extras/characters/) não têm uma pasta "-search"
        // otimizada dedicada — usa a imagem original direto. Sem esse
        // caso, True Characters caía no fallback "myranks-search" (pasta
        // que não existe pra essas imagens) e o thumb do resultado
        // simplesmente não carregava.
        if (path.startsWith('assets/images/extras/best-episodes/') || path.startsWith('assets/images/extras/characters/') || path.startsWith('assets/images/extras/individual-seasons/') || path.startsWith('assets/images/extras/upcoming-animes/') || path.startsWith('assets/images/extras/upcoming-animes/')) return path;
        const filename = path.split('/').pop();
        let baseFolder = 'assets/images/myranks-images';
        let folder = 'myranks-search';
        if (path.startsWith('assets/images/watchingnow-images/watchingnow/')) { baseFolder = 'assets/images/watchingnow-images'; folder = 'watchingnow-search'; }
        else if (path.startsWith('assets/images/plantowatch-images/plantowatch/')) { baseFolder = 'assets/images/plantowatch-images'; folder = 'plantowatch-search'; }
        return `${baseFolder}/${folder}/${filename}`;
      }

      // ── Wallpaper borrado dos cards do search ──────────────────────────
      // Antes: filter: blur(24px) saturate(2.2) brightness(.85) AO VIVO em cada
      // card. Filtro CSS em camada composta é reaplicado pela GPU a cada frame
      // em que o card é desenhado, ou seja, em todo frame da rolagem. Agora o
      // blur é assado UMA vez num bitmap pequeno (mesma ideia do .ambient-baked
      // dos cards das listas) e a classe .ambient-baked desliga o filter no CSS.
      // Os parâmetros espelham o CSS de cada variante (padrão/--tc e --ann).
      // Sem ctx.filter (Safari) ou com canvas "tainted" (ex.: abrir via file://),
      // cai no comportamento antigo (filter CSS) sem mudar nada.
      const SEARCH_AMBIENT_BAKE = {
        base: 'blur(5px) saturate(2.2) brightness(0.85)',
        ann:  'blur(3px) brightness(0.78) saturate(1.12)'
      };
      const __searchAmbientBakes = new Map(); // "variante|src" -> Promise<blobUrl|null>
      function bakeSearchAmbient(img, src, variant) {
        const key = variant + '|' + src;
        if (__searchAmbientBakes.has(key)) return __searchAmbientBakes.get(key);
        const job = new Promise((resolve) => {
          try {
            if (!img.naturalWidth || !img.naturalHeight) return resolve(null);
            const W = 128, H = 72, M = 16; // M: sobra pro blur não escurecer a borda
            const canvas = document.createElement('canvas');
            canvas.width = W;
            canvas.height = H;
            const g = canvas.getContext('2d', { alpha: false });
            if (!g || !('filter' in g)) return resolve(null);
            g.fillStyle = '#0a0a0e';
            g.fillRect(0, 0, W, H);
            g.filter = SEARCH_AMBIENT_BAKE[variant] || SEARCH_AMBIENT_BAKE.base;
            const cover = Math.max((W + M * 2) / img.naturalWidth, (H + M * 2) / img.naturalHeight);
            const w = img.naturalWidth * cover;
            const h = img.naturalHeight * cover;
            g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
            canvas.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : null), 'image/webp', 0.82);
          } catch (err) { resolve(null); }
        });
        __searchAmbientBakes.set(key, job);
        return job;
      }
      function paintSearchAmbient(img, ambient, src) {
        if (!ambient) return;
        const item = ambient.closest('.search-result-item');
        const variant = item && item.classList.contains('search-result-item--ann') ? 'ann' : 'base';
        const useOriginal = () => {
          if (!ambient.isConnected) return;
          ambient.style.backgroundImage = `url("${src}")`;
          ambient.classList.add('ready');
        };
        bakeSearchAmbient(img, src, variant).then((baked) => {
          if (!ambient.isConnected) return;
          if (!baked) return useOriginal();
          ambient.style.backgroundImage = `url("${baked}")`;
          ambient.classList.add('ambient-baked', 'ready');
        }, useOriginal);
      }

      // Mesma lógica de ouro/prata/bronze usada no True Characters e nos
      // cards de rank (rank-gold/silver/bronze) — só que aplicada ao
      // selo "#N" dos resultados da busca.
      function searchRankBadgeClass(rank) {
        const n = Number(rank);
        return n === 1 ? ' rank-gold' : n === 2 ? ' rank-silver' : n === 3 ? ' rank-bronze' : '';
      }

      function highlightTitle(title, query) {
        if (!query) return title;
        const idxFull = title.toLowerCase().indexOf(query.toLowerCase());
        if (idxFull !== -1) {
          return title.slice(0, idxFull) + '<mark>' + title.slice(idxFull, idxFull + query.length) + '</mark>' + title.slice(idxFull + query.length);
        }
        // Sem match exato da frase inteira (busca tolerante encontrou o
        // título mesmo assim) — destaca cada palavra digitada que
        // aparecer isolada no título, em vez de não destacar nada.
        const tokens = query.split(/\s+/).filter(t => t.length >= 2);
        if (!tokens.length) return title;
        const escaped = tokens
          .slice()
          .sort((a, b) => b.length - a.length)
          .map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        const re = new RegExp('(' + escaped.join('|') + ')', 'ig');
        return title.replace(re, '<mark>$1</mark>');
      }

      // ── Rotação da ordem das seções do "Watching Now" no comando "/all" ──
      // A cada vez que o comando "/all" é acionado (isto é, cada vez que o
      // usuário "abre" o resultado com /all), a lista cíclica de 6 grupos
      // [Fall, Summer, Spring, Winter, On Hold, Non-Seasonal] gira uma posição
      // para trás: começa em Fall, depois em Non-Seasonal, depois em
      // On Hold, depois em Winter, depois em Spring, depois em Summer, e
      // volta pra Fall.
      const WATCHING_NO_SEASON_KEY = '__no-season__';
      const WATCHING_BASE_ORDER = [...WATCHING_SEASON_ORDER, WATCHING_NO_SEASON_KEY];
      const WATCHING_ROTATION_STORAGE_KEY = 'watchingAllRotationIndex';

      function getWatchingRotationIndex() {
        const stored = parseInt(localStorage.getItem(WATCHING_ROTATION_STORAGE_KEY), 10);
        return Number.isFinite(stored) ? ((stored % WATCHING_BASE_ORDER.length) + WATCHING_BASE_ORDER.length) % WATCHING_BASE_ORDER.length : 0;
      }

      function advanceWatchingRotationIndex() {
        const len = WATCHING_BASE_ORDER.length;
        const next = (getWatchingRotationIndex() + 1) % len;
        try { localStorage.setItem(WATCHING_ROTATION_STORAGE_KEY, String(next)); } catch (e) {}
      }

      function getWatchingSectionOrder(rotate) {
        if (!rotate) return WATCHING_BASE_ORDER.slice();
        const len = WATCHING_BASE_ORDER.length;
        const rotationIndex = getWatchingRotationIndex();
        const startIdx = ((0 - rotationIndex) % len + len) % len;
        return WATCHING_BASE_ORDER.slice(startIdx).concat(WATCHING_BASE_ORDER.slice(0, startIdx));
      }

      // Agrupa os resultados em seções com cabeçalho (em vez da tag por item):
      // - itens de "watching" são divididos por temporada, igual à lista principal
      //   (com a ordem dos grupos rotativa quando `rotateWatchingOrder` é true, ou
      //   seja, quando a busca veio do comando "/all")
      // - itens de "plan" caem numa seção única "Planejo Assistir"
      // - qualquer outro item (ranking geral) cai em "Ranking Geral"
      // - quando `forcedCategory` é passado (comando de lista específica,
      //   ex: "/romance"), a seção "Ranking Geral" usa o rótulo e a cor
      //   daquela categoria (ex: "Romance Anime") em vez do genérico
      //   "Global Ranking" — e cada item recebe entry.forcedCategory, usado
      //   depois em categoryForResult() pra navegar pra página certa.
      function groupEntriesIntoSections(entries, rotateWatchingOrder, forcedCategory, prioritizeSearchMatches) {
        const watchingEntries = entries.filter(e => e.tag === 'watching');
        const planEntries = entries.filter(e => e.tag === 'plan');
        const upcomingEntries = entries.filter(e => e.tag === 'upcoming');
        const favEpEntries = entries.filter(e => e.tag === 'favep');
        const trueCharEntries = entries.filter(e => e.tag === 'trueCharacters');
        const seasonRankEntries = entries.filter(e => e.tag === 'seasonRanks');
        const otherEntries = entries.filter(e => e.tag !== 'watching' && e.tag !== 'plan' && e.tag !== 'upcoming' && e.tag !== 'favep' && e.tag !== 'trueCharacters' && e.tag !== 'seasonRanks');

        // Sempre (re)define forcedCategory nas entries desta renderização —
        // inclusive limpando (null) quando não há comando ativo — pra não
        // deixar "vazar" a categoria forçada de uma busca por comando
        // anterior (ex: "/romance") pra uma busca livre seguinte que
        // reaproveite o mesmo objeto de entry do índice.
        entries.forEach(e => { e.forcedCategory = forcedCategory || null; });

        const sections = [];

        // Upcoming Animes: uma seção própria, sem misturar esses títulos
        // com o Global Ranking. Também mantém a prévia do drawer na categoria.
        if (forcedCategory === 'upcoming') {
          const upcomingOnly = entries.filter(e => e.tag === 'upcoming');
          if (upcomingOnly.length) {
            sections.push({
              text: CATEGORY_LABEL.upcoming || 'Upcoming Animes',
              color: CATEGORY_HOVER_COLOR.upcoming || '#a3e635',
              mode: 'upcoming',
              items: upcomingOnly
            });
          }
          return sections;
        }

        // Season & Movie Ranks fica separado do Global Ranking, inclusive
        // quando acionado pelo comando /seasons na busca.
        if (forcedCategory === 'seasonRanks') {
          const seasonOnly = entries.filter(e => e.tag === 'seasonRanks');
          if (seasonOnly.length) {
            sections.push({
              text: CATEGORY_LABEL.seasonRanks || 'Seasons & Movies',
              color: CATEGORY_HOVER_COLOR.seasonRanks || '#cbd5e1',
              mode: 'seasonRanks',
              items: seasonOnly
            });
          }
          return sections;
        }

        // Announced Sequels: uma seção só, na ordem recebida (ordem da
        // lista), em vez de separar por Watching/Plan/Global.
        if (forcedCategory === 'announced') {
          const annEntries = entries.filter(e => e.tag !== 'favep' && e.tag !== 'trueCharacters');
          if (annEntries.length) {
            sections.push({
              text: CATEGORY_LABEL.announced || 'Announced Sequels',
              color: CATEGORY_HOVER_COLOR.announced || '#34d399',
              mode: 'announced',
              items: annEntries
            });
          }
          return sections;
        }

        if (watchingEntries.length) {
          const groups = {};
          watchingEntries.forEach(entry => {
            const key = entry.anime.season || WATCHING_NO_SEASON_KEY;
            (groups[key] = groups[key] || []).push(entry);
          });

          const labelFor = (key) => key === WATCHING_NO_SEASON_KEY
            ? WATCHING_NO_SEASON_LABEL
            : (WATCHING_SEASON_LABELS[key] || { text: key, color: CATEGORY_HOVER_COLOR.watching });

          const orderList = getWatchingSectionOrder(rotateWatchingOrder);
          orderList.forEach(key => {
            if (!groups[key]) return;
            const labelObj = labelFor(key);
            sections.push({ text: labelObj.text, color: labelObj.color, mode: 'watching', seasonKey: key, items: groups[key] });
          });

          // Fallback: qualquer temporada não prevista em WATCHING_BASE_ORDER
          // ainda aparece, só que depois das demais.
          Object.keys(groups).sort().forEach(key => {
            if (orderList.includes(key)) return;
            const labelObj = labelFor(key);
            sections.push({ text: labelObj.text, color: labelObj.color, mode: 'watching', seasonKey: key, items: groups[key] });
          });
        }

        if (planEntries.length) {
          sections.push({ text: 'Plan to Watch', color: CATEGORY_HOVER_COLOR.plan, mode: 'plan', items: planEntries });
        }

        if (upcomingEntries.length) {
          sections.push({
            text: CATEGORY_LABEL.upcoming || 'Upcoming Animes',
            color: CATEGORY_HOVER_COLOR.upcoming || '#a3e635',
            mode: 'upcoming',
            items: upcomingEntries
          });
        }

        // Global Ranking (e demais categorias forçadas) vem antes de Peak
        // Episodes e True Characters — essas duas são as de menor
        // importância na busca, então ficam por último.
        if (otherEntries.length) {
          const otherLabel = (forcedCategory && CATEGORY_LABEL[forcedCategory]) ? CATEGORY_LABEL[forcedCategory] : 'Global Ranking';
          const otherColor = (forcedCategory && CATEGORY_HOVER_COLOR[forcedCategory]) ? CATEGORY_HOVER_COLOR[forcedCategory] : '#7d8698';
          sections.push({ text: otherLabel, color: otherColor, mode: forcedCategory || 'all', items: otherEntries });
        }

        if (favEpEntries.length) {
          const favEpLabel = forcedCategory === 'favEpisodes' ? CATEGORY_LABEL.favEpisodes : 'Peak Episodes';
          sections.push({ text: favEpLabel, color: '#3b82f6', mode: 'favEpisodes', items: favEpEntries });
        }

        if (trueCharEntries.length) {
          sections.push({ text: CATEGORY_LABEL.trueCharacters, color: CATEGORY_HOVER_COLOR.trueCharacters, mode: 'trueCharacters', items: trueCharEntries });
        }

        if (seasonRankEntries.length) {
          sections.push({ text: CATEGORY_LABEL.seasonRanks, color: CATEGORY_HOVER_COLOR.seasonRanks, mode: 'seasonRanks', items: seasonRankEntries });
        }

        // Em pesquisas normais, a relevância do título deve valer mais
        // que a ordem fixa das seções. Assim, ao buscar "Kingdom", a
        // seção que contém o título exato vem antes de uma seção com
        // "Tomb Raider King". Nos comandos (/watching, /all etc.), a
        // ordem original das listas continua intacta.
        if (prioritizeSearchMatches) {
          const sectionScore = section => Math.max(...section.items.map(item => item.__searchScore || 0));
          sections.sort((a, b) => sectionScore(b) - sectionScore(a));
        }

        return sections;
      }

      let activeIndex = -1;
      let currentMatches = [];
      const SEARCH_HISTORY_KEY = 'myhtml_search_history';
      const SEARCH_HISTORY_MAX = 50;

      // Ao expandir/recolher o drawer com resultados já na tela, o HTML
      // precisa ser remontado no layout certo (o expandido usa o wrapper
      // .search-groups + grid-row/grid-column inline; o recolhido, não).
      // Sem isso, o CSS do modo novo era aplicado em cima do HTML do modo
      // antigo e os cards ficavam bagunçados.
      (function watchDrawerLayoutChange() {
        const drawerEl = searchResults && searchResults.closest('.category-drawer');
        if (!drawerEl || !('MutationObserver' in window)) return;
        let wasExpanded = drawerEl.classList.contains('expanded');
        let settleTimer = 0;
        const relayoutNow = () => {
          if (!lastRenderedSections) return;
          if (searchResults.classList.contains('is-empty-state')) return;
          renderEntries(null, lastRenderedQuery, { relayout: true });
        };
        new MutationObserver(() => {
          const nowExpanded = drawerEl.classList.contains('expanded');
          if (nowExpanded === wasExpanded) return;
          wasExpanded = nowExpanded;
          relayoutNow();
          // Se o drawer anima a largura, a medição imediata pode estar
          // desatualizada: confere de novo depois da transição e só
          // remonta se a largura realmente mudou.
          clearTimeout(settleTimer);
          settleTimer = setTimeout(() => {
            if ((searchResults.clientWidth || 0) !== lastRenderedStageW) relayoutNow();
          }, 400);
        }).observe(drawerEl, { attributes: true, attributeFilter: ['class'] });
      })();

      function loadSearchHistory() {
        try {
          const parsed = JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || '[]');
          if (!Array.isArray(parsed)) return [];
          return parsed
            .filter(v => typeof v === 'string' && v.trim())
            .slice(-SEARCH_HISTORY_MAX);
        } catch (e) {
          return [];
        }
      }

      function saveSearchHistory() {
        try { localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(searchHistory)); } catch (e) {}
      }

      const searchHistory = loadSearchHistory();
      let searchHistoryIndex = searchHistory.length;
      let searchHistoryDraft = '';

      function rememberSearchQuery(value) {
        const query = String(value || '').trim();
        if (query.length < MIN_QUERY_LENGTH || query.startsWith('/')) return;
        const existingIndex = searchHistory.indexOf(query);
        if (existingIndex !== -1) searchHistory.splice(existingIndex, 1);
        searchHistory.push(query);
        if (searchHistory.length > SEARCH_HISTORY_MAX) searchHistory.shift();
        searchHistoryIndex = searchHistory.length;
        searchHistoryDraft = '';
        saveSearchHistory();
      }

      function applySearchHistoryValue(value) {
        searchInput.value = value;
        searchInput.setSelectionRange(value.length, value.length);
        searchInput.dispatchEvent(new Event('input'));
      }

      function moveSearchHistory(direction) {
        if (!searchHistory.length) return false;
        if (searchHistoryIndex === -1 || searchHistoryIndex >= searchHistory.length) {
          searchHistoryIndex = searchHistory.length;
          searchHistoryDraft = searchInput.value;
        }
        const nextIndex = Math.max(0, Math.min(searchHistory.length, searchHistoryIndex + direction));
        if (nextIndex === searchHistoryIndex) return false;
        searchHistoryIndex = nextIndex;
        applySearchHistoryValue(
          searchHistoryIndex === searchHistory.length
            ? searchHistoryDraft
            : searchHistory[searchHistoryIndex]
        );
        return true;
      }

      function isSearchTabOpen() {
        return isDrawerOpen && !!document.querySelector('.drawer-tab[data-tab="search"].active');
      }

      function closeSearchDrawer(skipScrollRestore) {
        closeDrawer(skipScrollRestore);
      }

      // reserveNs: quando false, cards SEM faixa de "nova temporada" não reservam
      // os 22px dela (usado no drawer expandido, quando nenhum card da fileira
      // tem a faixa). Padrão (true) mantém o comportamento antigo.
      function buildResultItemHtml(entry, i, acc, accGlow, query, reserveNs) {
            // Upcoming Animes reaproveita o layout visual de Announced Sequels
            // (pôster vertical à esquerda e texto sobre ambient à direita).
            const usesAnnouncedCardStyle = entry.tag === 'upcoming' ||
              (entry.forcedCategory === 'announced' && entry.tag !== 'favep' && entry.tag !== 'trueCharacters');
            const isFavEpisodeCard = entry.tag === 'favep';
            // Next Season vira a 3ª linha dentro do bloco de texto (como nas listas),
            // em todos os cards da busca, exceto Peak Episodes e True Characters.
            const nestNs = entry.tag !== 'favep' && entry.tag !== 'trueCharacters' && entry.tag !== 'upcoming';
            // Cards "normais" da busca seguem o padrão das listas: #NN à esquerda do
            // nome, info trocando com o Next Season no hover e as duas setinhas.
            // Ficam de fora: Coming Soon (announced), Upcoming, Peak Episodes e True Characters.
            const isListCard = !usesAnnouncedCardStyle && entry.tag !== 'favep' && entry.tag !== 'trueCharacters' && entry.tag !== 'upcoming';
            const nsStripHtml = (() => {
                      // No card de Peak Episodes (favep) não mostramos a faixa de
                      // "nova temporada anunciada" — ela não faz sentido nesse
                      // contexto (o card é sobre um episódio específico, não sobre
                      // o anime como um todo).
                      if (entry.tag === 'favep' || entry.tag === 'upcoming') return '';
                      const nsLines = getNextSeasonMapLines(entry.anime.id);
                      if (!nsLines.length) return '';
                      const isMulti = nsLines.length > 1;
                      return `<div class="announce-strip search-result-next-season"${isMulti ? ` data-lines='${JSON.stringify(nsLines).replace(/'/g, "&apos;")}'` : ''}>
                                <div class="announce-track"><span class="announce-line">${nsLines[0]}</span></div>
                              </div>`;
                    })();
            const metaLineHtml = (() => {
              if (entry.tag === 'favep') {
                return entry.anime.subtitle ? `<span class="search-result-meta">${entry.anime.subtitle}</span>` : '';
              }
              if (entry.tag !== 'watching') {
                return entry.anime.info ? `<span class="search-result-meta">${String(entry.anime.info).split(/<br\s*\/?>/i)[0].trim()}</span>` : '';
              }
              const remaining = String(entry.anime.info || '')
                .split(/<br\s*\/?>/i)[0]
                .replace(/[-–:]?\s*Progress:\s*(?:\d+|-)\s*\/\s*(?:\d+|-)\s*/i, '')
                .trim();
              return remaining ? `<span class="search-result-meta">${remaining}</span>` : '';
            })();
            const progressHtml = entry.tag === 'watching' ? buildSearchProgressHtml(entry.anime, acc) : '';
            // Card com info E Next Season: mostra o info e troca pelo Next Season no hover.
            const altInfoNs = isListCard && !!nsStripHtml && !!metaLineHtml;
            const nsBadgeHtml = (isListCard && nsStripHtml)
              ? '<span class="ns-badge" title="Tem Next Season" aria-label="Tem Next Season"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="7 6 12 11 17 6"></polyline><polyline points="7 13 12 18 17 13"></polyline></svg></span>'
              : '';
            const useTitleRow = usesAnnouncedCardStyle || isListCard || isFavEpisodeCard;
            return `
              <div class="search-result-item${entry.tag === 'trueCharacters' ? ' search-result-item--tc' : ''}${isFavEpisodeCard ? ' search-result-item--favep' : ''}${isListCard ? ' search-result-item--list' : ''}${altInfoNs ? ' info-ns-alt' : ''}${usesAnnouncedCardStyle ? ' search-result-item--ann' : ''}${entry.tag === 'watching' ? ' search-result-item--watching' : ''}${(entry.tag !== 'favep' && entry.tag !== 'trueCharacters' && !getNextSeasonMapLines(entry.anime.id).length && reserveNs !== false && !isListCard) ? ' search-result-item--no-ns' : ''}" data-idx="${i}" role="option" style="--acc: ${acc}; --acc-glow: ${accGlow};">
                <div class="search-result-card-inner">
                  <div class="search-result-ambient" aria-hidden="true"></div>
                  <div class="search-result-ambient-shade" aria-hidden="true"></div>
                  <div class="search-result-thumb-wrap">
                    <img class="search-result-thumb" data-src="${(entry.forcedCategory === 'announced' && entry.tag !== 'favep' && entry.tag !== 'trueCharacters' && typeof sequelsThumbSrc === 'function') ? sequelsThumbSrc(entry.anime.img) : searchThumbSrc(entry.tag === 'favep' ? getFavEpThumb(entry.anime) : entry.anime.img)}" alt="" loading="lazy" decoding="async">

                  </div>
                  <div class="search-result-info">
                    ${nsBadgeHtml}
                    ${useTitleRow ? '<div class="search-result-title-row">' : ''}${buildSearchRankHtml(entry)}
                    <span class="search-result-title">${highlightTitle(entry.anime.title, query)}</span>${useTitleRow ? '</div>' : ''}
                    ${(entry.__matchedAlias && entry.tag !== 'favep') ? `<span class="search-result-alias">aka: ${escapeHtml(entry.__matchedAlias)}</span>` : ''}
                    ${altInfoNs ? `<div class="search-result-swap">${metaLineHtml}${nsStripHtml}</div>` : metaLineHtml}
                    ${progressHtml}
                    ${(nestNs && !altInfoNs) ? nsStripHtml : ''}
                  </div>
                    ${nestNs ? '' : nsStripHtml}
                </div>
                <svg class="search-result-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>
              </div>`;
      }

      // Guarda as seções da última renderização pra poder remontar só o
      // LAYOUT (ao expandir/recolher o drawer) sem refazer a busca, sem
      // avançar a rotação do Watching Now e sem trocar as imagens.
      let lastRenderedSections = null;
      let lastRenderedQuery = '';
      let lastRenderedStageW = 0;

      function renderEntries(entries, query, opts) {
        const relayout = !!(opts && opts.relayout && lastRenderedSections);
        const cmd = getSlashCommand(query);
        const shouldRotateWatching = !!(cmd && SLASH_COMMANDS[cmd].rotateWatching);
        const forcedCategory = cmd ? (CATEGORY_FOR_COMMAND[cmd] || null) : null;
        const sections = relayout
          ? lastRenderedSections
          : groupEntriesIntoSections(entries, shouldRotateWatching, forcedCategory, !!normalize(query) && !cmd);
        // Só avança a rotação depois de já ter montado as seções desta
        // renderização, pra próxima vez que o comando for acionado começar
        // do próximo grupo da lista cíclica.
        if (shouldRotateWatching && !relayout) advanceWatchingRotationIndex();
        lastRenderedSections = sections.some(sec => sec.items.length) ? sections : null;
        lastRenderedQuery = query;
        currentMatches = sections.flatMap(section => section.items);
        activeIndex = -1;

        if (!currentMatches.length) {
          favEpVisibleIdsLastRender = new Set();
          searchResults.classList.add('is-empty-state');
          if (searchPanelEl) searchPanelEl.classList.toggle('is-no-results', !!query);
          searchResults.innerHTML = query
            ? `<div class="search-empty">
                <div class="search-empty-title search-empty-title--caps">NADA ENCONTRADO</div>
                <div class="search-empty-sub">Não achamos nenhum <mark>${escapeHtml(query)}</mark>. Tente outro nome ou revise a digitação.</div>
              </div>`
            : `<div class="search-empty">
                <div class="search-empty-title">Nada por aqui ainda</div>
              </div>`;
          return;
        }

        // Ids de Peak Episodes visíveis NESTA renderização — usado pelo
        // getFavEpThumb() acima pra saber se o item "continuou visível"
        // (mesma busca sendo completada, mantém a imagem) ou "sumiu e
        // voltou" (nova busca de fato, avança pra próxima imagem). Só
        // sobrescreve favEpVisibleIdsLastRender no final desta função,
        // depois que getFavEpThumb() já comparou com o estado anterior.
        const favEpIdsThisRender = new Set(
          currentMatches.filter(e => e.tag === 'favep').map(e => e.anime.id)
        );

        searchResults.classList.remove('is-empty-state');
        if (searchPanelEl) searchPanelEl.classList.remove('is-no-results');

        const accFor = (section) => {
          const acc = section.color || '#e2e8f0';
          let accGlow = 'transparent';
          try {
            const { r, g, b } = hexToRgb(acc);
            accGlow = `rgba(${r}, ${g}, ${b}, 0.35)`;
          } catch (e) {}
          return { acc, accGlow };
        };

        // ── Empacotamento das seções ──────────────────────────────
        // Só no drawer expandido (grade de 6 colunas; card normal = 2
        // colunas, True Characters = 3). Cada seção é quebrada em
        // "pedaços" de uma fileira; o 1º pedaço leva o título. Cada
        // categoria fica na(s) sua(s) própria(s) linha(s): nenhuma
        // seção divide linha com outra, mesmo que sobre espaço.
        const expandedLayout = !!searchResults.closest('.category-drawer.expanded');
        const stageW = searchResults.clientWidth || 0;
        lastRenderedStageW = stageW;
        const basePerRow = stageW && stageW <= 480 ? 1 : (stageW && stageW <= 760 ? 2 : 3);
        const pieces = [];
        if (expandedLayout) {
          const rows = [];
          // Tipo de cada linha ('tc' = True Characters, 'other' = o resto).
          // Personagens nunca dividem linha com animes/episódios (e vice-versa),
          // mesmo que sobre espaço — cada tipo fica na sua própria fileira.
          const rowKinds = [];
          sections.forEach(section => {
            const isTc = section.items.every(e => e.tag === 'trueCharacters');
            // Announced Sequels: 2 por fileira (pôster mantém o tamanho de antes).
            const isAnn = !isTc && section.items.every(e =>
              (e.forcedCategory === 'announced' || e.tag === 'upcoming') &&
              e.tag !== 'favep' && e.tag !== 'trueCharacters'
            );
            const kind = isTc ? 'tc' : (isAnn ? 'ann' : 'other');
            const perRow = (isTc || isAnn) ? Math.min(2, basePerRow) : basePerRow;
            const unit = 6 / perRow;
            let prevRow = -1;
            for (let k = 0, first = true; k < section.items.length; k += perRow, first = false) {
              const chunk = section.items.slice(k, k + perRow);
              const units = chunk.length * unit;
              // Cada categoria ocupa suas próprias linhas: nunca divide
              // linha com outra categoria (nem com sobras de outra), então
              // todo pedaço abre uma linha nova.
              rows.push(6); rowKinds.push(kind);
              const r = rows.length - 1;
              rows[r] -= units;
              prevRow = r;
              pieces.push({ section, items: chunk, row: r, span: units, head: first, ann: isAnn && basePerRow === 3 });
            }
          });
          // Ordem visual: por linha (estável) — assim as setas ↑/↓ e o
          // setActiveResult seguem exatamente o que aparece na tela.
          pieces.sort((x, y) => x.row - y.row);
        } else {
          sections.forEach(section => pieces.push({ section, items: section.items, row: 0, span: 0, head: true }));
        }
        currentMatches = pieces.flatMap(pc => pc.items);

        // Linhas que têm pelo menos um bloco com título. Nelas, os
        // blocos de continuação ganham um cabeçalho fantasma (só pra
        // alinhar os cards). Linhas SÓ de continuação ficam sem
        // cabeçalho e coladas na linha de cima (mesma categoria =
        // mais perto que o normal).
        const rowsWithHead = new Set(pieces.filter(p => p.head).map(p => p.row));
        let idxCounter = 0;
        // Contador de resultados da seção (ex: "3 ANIMES"). Personagens e
        // episódios usam o próprio substantivo.
        const searchSectionCountLabel = (section) => {
          const n = section.items.length;
          const all = (tag) => section.items.every(e => e.tag === tag);
          const noun = all('trueCharacters') ? ['CHARACTER', 'CHARACTERS']
            : all('favep') ? ['EPISODE', 'EPISODES']
            : all('seasonRanks') ? ['ENTRY', 'ENTRIES']
            : ['ANIME', 'ANIMES'];
          return `${n} ${n === 1 ? noun[0] : noun[1]}`;
        };
        const piecesHtml = pieces.map(pc => {
          const isCont = expandedLayout && !pc.head && !rowsWithHead.has(pc.row);
          const headerHtml = (pc.head || (expandedLayout && !isCont)) ? `
            <div class="search-section-header${pc.head ? '' : ' is-ghost'}${pc.head && pc.section.mode ? ' is-link' : ''}" style="--section-color: ${pc.section.color};"${pc.head ? (pc.section.mode ? ` data-mode="${pc.section.mode}"${pc.section.seasonKey ? ` data-season="${pc.section.seasonKey}"` : ''} role="link" tabindex="0"`: '') : ' aria-hidden="true"'}>
              <span class="search-section-text">${pc.section.text}</span>
              <span class="search-section-count">${searchSectionCountLabel(pc.section)}</span>
              <div class="search-section-line"></div>
            </div>` : '';
          const { acc, accGlow } = accFor(pc.section);
          // Cada pedaço (piece) é uma fileira. Se ALGUM card da fileira tem a
          // faixa de "nova temporada", todos reservam o espaço dela (ficam
          // alinhados); se nenhum tem, ninguém reserva o espaço extra.
          const rowHasNs = pc.items.some(e => e.tag !== 'favep' && getNextSeasonMapLines(e.anime.id).length > 0);
          const reserveNs = expandedLayout ? rowHasNs : true;
          const itemsHtml = pc.items.map(entry => buildResultItemHtml(entry, idxCounter++, acc, accGlow, query, reserveNs)).join('');
          const style = expandedLayout
            ? ` style="grid-row: ${pc.row + 1}; grid-column: span ${pc.span}; --m: ${pc.items.length};${pc.ann ? ' --ann-poster-col: 27.6%;' : ''}"`
            : '';
          return `<div class="search-section-group${isCont ? ' is-cont' : ''}"${style}>${headerHtml}${itemsHtml}</div>`;
        }).join('');
        searchResults.innerHTML = expandedLayout
          ? `<div class="search-groups">${piecesHtml}</div>`
          : piecesHtml;

        favEpVisibleIdsLastRender = favEpIdsThisRender;

        initAnnounceStrips();

        searchResults.querySelectorAll('.search-result-thumb').forEach(img => {
          const src = img.getAttribute('data-src');
          if (!src) return;
          const item = img.closest('.search-result-item');
          const ambient = item ? item.querySelector('.search-result-ambient') : null;
          img.addEventListener('load', () => {
            // Mesma URL do thumb, já em cache — vira o wallpaper borrado do card
            // (com o blur assado; ver paintSearchAmbient).
            if (ambient && !__MOBILE_LITE) paintSearchAmbient(img, ambient, src);
          }, { once: true });
          img.src = src;
        });

        searchResults.querySelectorAll('.search-result-item').forEach(el => {
          el.addEventListener('click', (e) => {
            // Se o usuário estava selecionando texto (pra copiar o nome, por
            // exemplo), não navega — só navega em um clique "seco".
            const selection = window.getSelection();
            if (selection && selection.toString().length > 0 && el.contains(selection.anchorNode)) return;
            const idx = parseInt(el.getAttribute('data-idx'), 10);
            selectResult(idx);
          });
        });
      }

      // Clicar no título de uma categoria nos resultados (ex: "Spring
      // Season 2026", "Plan to Watch", "Global Ranking", "Peak Episodes")
      // leva direto pra lista dessa categoria. Reaproveita o clique do
      // item correspondente do drawer (hash, scroll, render e fechar o
      // drawer ficam idênticos a escolher a categoria no menu).
      let __seasonJumpCancel = null;
      function scrollToWatchingSeason(seasonKey) {
        if (!seasonKey) return;
        if (__seasonJumpCancel) __seasonJumpCancel();
        const findHeader = () => {
          const list = document.getElementById('animeRankingList');
          return list && Array.from(list.querySelectorAll('.season-header[data-season]'))
            .find(h => h.getAttribute('data-season') === seasonKey);
        };
        const html = document.documentElement;
        const prevBehavior = html.style.scrollBehavior;
        html.style.scrollBehavior = 'auto';
        let stopped = false;
        let timer = 0;
        const stop = () => {
          if (stopped) return;
          stopped = true;
          clearInterval(timer);
          html.style.scrollBehavior = prevBehavior;
          ['wheel', 'touchstart', 'keydown'].forEach(t => window.removeEventListener(t, stop, true));
          __seasonJumpCancel = null;
        };
        __seasonJumpCancel = stop;
        // Se o usuário rolar/tocar por conta própria, para de corrigir.
        ['wheel', 'touchstart', 'keydown'].forEach(t => window.addEventListener(t, stop, { capture: true, passive: true }));
        const OFFSET = 90;
        let ticks = 0;
        const jump = () => {
          const header = findHeader();
          if (ticks === 0) console.log('[season-jump] temporada:', seasonKey, '| cabeçalho encontrado:', !!header);
          if (header) {
            if (document.body.style.position === 'fixed') releaseBodyScrollForNavigation();
            // scrollIntoView funciona com qualquer contêiner rolável; depois
            // sobe OFFSET px pra deixar o título respirando no topo.
            header.scrollIntoView({ behavior: 'auto', block: 'start', inline: 'nearest' });
            window.scrollBy(0, -OFFSET);
          }
          // Corrige por ~3s: fechar o drawer restaura o scroll antigo e as
          // capas carregando mudam a altura da lista.
          if (++ticks >= 30) stop();
        };
        jump();
        timer = setInterval(jump, 100);
      }

      function openCategoryFromSearch(mode, seasonKey) {
        if (!mode) return;
        if (mode === 'watching' && seasonKey) {
          openCategoryFromSearch(mode);
          scrollToWatchingSeason(seasonKey);
          return;
        }
        const targetItem = (typeof drawerItems !== 'undefined' && Array.isArray(drawerItems))
          ? drawerItems.find(item => item.getAttribute('data-mode') === mode)
          : document.querySelector(`.drawer-item[data-mode="${mode}"]:not([disabled])`);
        if (targetItem) { targetItem.click(); return; }
        // Categoria sem item no drawer: troca direto.
        window.__posterReturnAfterSearch = null;
        releaseBodyScrollForNavigation();
        if (currentCategory !== mode) {
          currentCategory = mode;
          render();
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
        closeSearchDrawer();
      }

      // Hover dos títulos de categoria da busca: igual ao do título de
      // temporada do Watching Now — só o texto escurece (fade suave) e o
      // cursor vira mãozinha. A linha ao lado não muda. Injetado aqui
      // porque o CSS da página não faz parte deste arquivo.
      if (!document.getElementById('searchSectionHeaderHoverStyle')) {
        const hoverStyle = document.createElement('style');
        hoverStyle.id = 'searchSectionHeaderHoverStyle';
        hoverStyle.textContent = `
          .search-section-header.is-link .search-section-text {
            cursor: pointer;
            transition: opacity .2s ease;
          }
          .search-section-header.is-link .search-section-text:hover,
          .search-section-header.is-link:focus-visible .search-section-text {
            opacity: .75;
          }
          .search-section-header.is-link:focus-visible { outline: none; }
        `;
        document.head.appendChild(hoverStyle);
      }

      if (searchResults && !searchResults.__sectionHeaderLinks) {
        searchResults.__sectionHeaderLinks = true;
        const headerFromEvent = (e) => {
          const header = e.target.closest && e.target.closest('.search-section-header.is-link');
          return header && searchResults.contains(header) ? header : null;
        };
        searchResults.addEventListener('click', (e) => {
          const header = headerFromEvent(e);
          if (!header) return;
          // Só o texto do título é clicável (a linha ao lado não).
          if (!e.target.closest('.search-section-text')) return;
          const selection = window.getSelection();
          if (selection && selection.toString().length > 0 && header.contains(selection.anchorNode)) return;
          openCategoryFromSearch(header.getAttribute('data-mode'), header.getAttribute('data-season'));
        });
        searchResults.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          const header = headerFromEvent(e);
          if (!header || e.target !== header) return;
          e.preventDefault();
          openCategoryFromSearch(header.getAttribute('data-mode'), header.getAttribute('data-season'));
        });
      }

      // Volta o palco pro carrossel: some com os cards de resultado e some
      // com a classe que revela a grade (ver CSS de .has-min-query).
      function resetToCarouselStage() {
        searchResults.innerHTML = '';
        searchResults.classList.remove('is-empty-state');
        currentMatches = [];
        activeIndex = -1;
        favEpVisibleIdsLastRender = new Set();
        if (searchPanelEl) searchPanelEl.classList.remove('has-min-query');
        if (searchPanelEl) searchPanelEl.classList.remove('is-no-results');
      }

      // pré-definidos agrupados nas mesmas seções de sempre.
      // "/all"        -> tudo (Global Ranking + Watching Now + Plan to Watch)
      // "/ranking"    -> só Global Ranking
      // "/watching"   -> só Watching Now
      // "/planwatch"  -> só Plan to Watch
      // "/romance"    -> só a lista Romance Anime
      // "/isekai"     -> só a lista Isekai & Reincarnation
      // "/sport"      -> só a lista Sport Anime
      // "/mecha"      -> só a lista Mecha/Cyberpunk
      // "/incomplete" -> só a lista Incomplete
      // "/announced"  -> só a lista Announced Sequels
      // "/peak"       -> só a lista Peak Episodes
      //
      // As últimas 7 usam os mesmos dados/critérios de getFilteredData()
      // (SUB_CATEGORY_SETS, planIds, nextSeasonMap), só que aplicados em
      // cima das entries do índice de busca (que já carregam a tag de
      // origem: 'watching' | 'plan' | 'favep' | null-para-animeData).
      function isSubCategoryEntry(entry, key) {
        // Mesma regra de getFilteredData(mode) pra romance/isekai/sports/mecha:
        // só conta quem vem do Global Ranking (tag null) e não está em Plan to Watch.
        return entry.tag === null
          && SUB_CATEGORY_SETS[key].has(entry.anime.id)
          && !planIds.has(entry.anime.id);
      }
      const ANNOUNCED_RANKED_IDS = new Set(
        animeData.filter(a => getComingSoonKeys(a.id).length && !planIds.has(a.id)).map(a => a.id)
      );
      const SLASH_COMMANDS = {
        '/all':         { filter: () => true,                         rotateWatching: true  },
        '/ranking':     { filter: entry => entry.tag !== 'watching' && entry.tag !== 'plan' && entry.tag !== 'upcoming' && entry.tag !== 'favep' && entry.tag !== 'trueCharacters' && entry.tag !== 'seasonRanks', rotateWatching: false },
        '/watching':    { filter: entry => entry.tag === 'watching',  rotateWatching: true  },
        '/planwatch':   { filter: entry => entry.tag === 'plan',      rotateWatching: false },
        '/romance':     { filter: entry => isSubCategoryEntry(entry, 'romance'), rotateWatching: false },
        '/isekai':      { filter: entry => isSubCategoryEntry(entry, 'isekai'),  rotateWatching: false },
        '/sport':       { filter: entry => isSubCategoryEntry(entry, 'sports'),  rotateWatching: false },
        '/mecha':       { filter: entry => isSubCategoryEntry(entry, 'mecha'),   rotateWatching: false },
        '/incomplete':  { filter: entry => entry.tag === null && !!entry.anime.info && (entry.anime.info.includes('pause-icon') || entry.anime.info.includes('⏸')) && !planIds.has(entry.anime.id), rotateWatching: false },
        // Mesma regra da lista Announced Sequels: se o anime já está no All
        // Ranking, essa é a entrada canônica — a cópia do Watching Now não
        // aparece de novo (casos como Kingdom e DanMachi).
        '/announced':   { filter: entry => {
            const id = entry.anime.id;
            if (!getComingSoonKeys(id).length) return false;
            if (entry.tag === null) return !planIds.has(id);
            if (entry.tag === 'watching') return !ANNOUNCED_RANKED_IDS.has(id);
            return entry.tag === 'plan';
          }, rotateWatching: false },
        '/upcoming':    { filter: entry => entry.tag === 'upcoming', rotateWatching: false },
        '/episodes':        { filter: entry => entry.tag === 'favep', rotateWatching: false },
        '/characters':      { filter: entry => entry.tag === 'trueCharacters', rotateWatching: false },
        '/seasons':         { filter: entry => entry.tag === 'seasonRanks', rotateWatching: false }
      };
      // Mapeia cada comando pra chave de categoria usada em CATEGORY_LABEL /
      // CATEGORY_HOVER_COLOR / navigateToAnimeInCategory, pra rotular a
      // seção de resultados corretamente e navegar pra página certa ao
      // clicar num item.
      const CATEGORY_FOR_COMMAND = {
        '/romance':    'romance',
        '/isekai':     'isekai',
        '/sport':      'sports',
        '/mecha':      'mecha',
        '/incomplete': 'incomplete',
        '/announced':  'announced',
        '/upcoming':   'upcoming',
        '/episodes':       'favEpisodes',
        '/characters':     'trueCharacters',
        '/seasons':        'seasonRanks'
      };
      Object.entries(CATEGORY_FOR_COMMAND).forEach(([cmd, mode]) => {
        if (UNAVAILABLE_MODES.has(mode)) delete SLASH_COMMANDS[cmd];
      });
      const SLASH_COMMAND_LIST = Object.keys(SLASH_COMMANDS);

      // ── Prévia (hover no drawer expandido): mesmos cards da busca ──
      // Monta o HTML dos primeiros cards da lista como se fosse o resultado
      // do comando (/sport, /romance...), reaproveitando o template real.
      const PREVIEW_MODE_FILTER = {
        all:           entry => entry.tag === null && !planIds.has(entry.anime.id),
        romance:       SLASH_COMMANDS['/romance'].filter,
        isekai:        SLASH_COMMANDS['/isekai'].filter,
        sports:        SLASH_COMMANDS['/sport'].filter,
        mecha:         SLASH_COMMANDS['/mecha'].filter,
        watching:      SLASH_COMMANDS['/watching'].filter,
        plan:          SLASH_COMMANDS['/planwatch'].filter,
        incomplete:    SLASH_COMMANDS['/incomplete'].filter,
        announced:     SLASH_COMMANDS['/announced'].filter,
        upcoming:      entry => entry.tag === 'upcoming',
        favEpisodes:   SLASH_COMMANDS['/episodes'].filter,
        trueCharacters: SLASH_COMMANDS['/characters'].filter
      };
      const PREVIEW_MODE_FORCED = {
        romance: 'romance', isekai: 'isekai', sports: 'sports',
        mecha: 'mecha', incomplete: 'incomplete', announced: 'announced', upcoming: 'upcoming',
        favEpisodes: 'favEpisodes', trueCharacters: 'trueCharacters'
      };
      // Ordem aleatória da prévia: um valor sorteado por entrada, por modo.
      const __previewOrder = new Map();
      function previewRand(mode, entry) {
        let m = __previewOrder.get(mode);
        if (!m) { m = new Map(); __previewOrder.set(mode, m); }
        if (!m.has(entry)) m.set(entry, Math.random());
        return m.get(entry);
      }
      window.__resetSearchPreviewShuffle = function () { __previewOrder.clear(); };
      window.__buildSearchPreview = function (mode, target, limit) {
        const filter = PREVIEW_MODE_FILTER[mode];
        if (!filter || !target) return 0;
        const entries = searchIndex.filter(filter);
        // groupEntriesIntoSections grava forcedCategory nas entries; guarda
        // e restaura pra não interferir numa busca que esteja na tela.
        const saved = entries.map(e => e.forcedCategory);
        const sections = groupEntriesIntoSections(entries, false, PREVIEW_MODE_FORCED[mode] || null, false);
        // Em vez de seguir a ordem do ranking, sorteia quais cards aparecem.
        // O sorteio é guardado por modo e só é refeito quando o drawer é
        // aberto de novo (__resetSearchPreviewShuffle) — enquanto estiver
        // aberto, passar o mouse de volta numa lista mostra sempre os mesmos.
        const pairs = [];
        sections.forEach(section => section.items.forEach(entry => pairs.push({ section, entry })));
        pairs.sort((a, b) => previewRand(mode, a.entry) - previewRand(mode, b.entry));
        const picked = pairs.slice(0, limit);
        const html = [];
        let n = 0;
        // Mesma mecânica da busca: se ALGUM card da fileira tem a faixa de
        // "nova temporada", todos da fileira reservam o espaço dela; se
        // nenhum tem, ninguém reserva. Fileira = grupo de `perRow` cards
        // (3 por padrão; 2 em True Characters; menos em palco estreito).
        const pvW = target.clientWidth || 0;
        const pvBase = pvW && pvW <= 480 ? 1 : (pvW && pvW <= 760 ? 2 : 3);
        const pvPerRow = (mode === 'trueCharacters' || mode === 'announced') ? Math.min(2, pvBase) : pvBase;
        const pvRowHasNs = [];
        for (let k = 0; k < picked.length; k += pvPerRow) {
          pvRowHasNs.push(picked.slice(k, k + pvPerRow).some(p => p.entry.tag !== 'favep' && getNextSeasonMapLines(p.entry.anime.id).length > 0));
        }
        picked.forEach(({ section, entry }, pi) => {
          const acc = section.color || '#e2e8f0';
          let accGlow = 'transparent';
          try { const { r, g, b } = hexToRgb(acc); accGlow = `rgba(${r}, ${g}, ${b}, 0.35)`; } catch (e) {}
          html.push(buildResultItemHtml(entry, -1, acc, accGlow, '', pvRowHasNs[Math.floor(pi / pvPerRow)]));
          n++;
        });
        target.innerHTML = html.join('');
        entries.forEach((e, k) => { e.forcedCategory = saved[k]; });
        // Clique num card da prévia leva pro anime, igual ao resultado de busca.
        const shown = picked.map(p => p.entry);
        target.querySelectorAll('.search-result-item').forEach((el, k) => {
          const entry = shown[k];
          if (!entry) return;
          el.addEventListener('click', () => {
            const prevForced = entry.forcedCategory;
            entry.forcedCategory = PREVIEW_MODE_FORCED[mode] || null;
            const cat = categoryForResult(entry);
            entry.forcedCategory = prevForced;
            openSearchEntry(entry, cat);
          });
        });
        target.querySelectorAll('.search-result-thumb').forEach(img => {
          const src = img.getAttribute('data-src');
          if (!src) return;
          const item = img.closest('.search-result-item');
          const ambient = item ? item.querySelector('.search-result-ambient') : null;
          img.addEventListener('load', () => {
            if (ambient && !__MOBILE_LITE) paintSearchAmbient(img, ambient, src);
          }, { once: true });
          img.src = src;
        });
        initAnnounceStrips();
        return n;
      };

      function getSlashCommand(query) {
        const norm = normalize(query);
        return SLASH_COMMANDS[norm] ? norm : null;
      }

      // Primeiro "malName" cadastrado do anime: percorre a lista "mal" na
      // ordem, ignora separadores (spacer) e entradas sem malName, e devolve
      // o primeiro nome encontrado (normalmente o da 1ª temporada). Antes só
      // olhava mal[0], então falhava quando o primeiro item era um separador
      // ou não tinha malName. Os nomes das temporadas seguintes continuam
      // fora da busca, pra não gerar falsos positivos entre animes diferentes.
      function firstMalNameOf(anime) {
        if (!anime || !Array.isArray(anime.mal)) return '';
        for (const m of anime.mal) {
          if (!m || isMalDividerEntry(m)) continue;
          if (typeof m.malName === 'string' && m.malName.trim()) return m.malName.trim();
        }
        return '';
      }

      // ── Busca por anime também mostra os True Characters dele ──
      // Cada personagem em trueCharactersData guarda em "info" o título da
      // obra de origem. Aqui montamos (uma vez, sob demanda) um mapa
      // id do anime (em animeData) -> entradas de personagem do índice,
      // usando a mesma regra do poster lightbox (findAllAnimeForCharacter).
      let charactersByOriginIdCache = null;
      function getCharactersByOriginId() {
        if (charactersByOriginIdCache) return charactersByOriginIdCache;
        const map = new Map();
        searchIndex.forEach(entry => {
          if (entry.tag !== 'trueCharacters') return;
          let origin = null;
          try { origin = findAllAnimeForCharacter(entry.anime.info); } catch (e) {}
          if (!origin) return;
          if (!map.has(origin.id)) map.set(origin.id, []);
          map.get(origin.id).push(entry);
        });
        charactersByOriginIdCache = map;
        return map;
      }

      // Recebe os resultados da busca e acrescenta (sem duplicar) os
      // personagens das obras que apareceram bem colocadas. Os personagens
      // herdam uma nota logo abaixo da do anime, então a seção "True
      // Characters" fica logo depois da seção do anime.
      const ORIGIN_CHARACTERS_MIN_SCORE = 450;
      const ORIGIN_CHARACTERS_MAX_ANIME = 3;
      const ORIGIN_CHARACTERS_MAX_TOTAL = 12;
      function appendOriginCharacters(matches) {
        const byOrigin = getCharactersByOriginId();
        if (!byOrigin.size) return matches;
        const present = new Set(matches.map(e => e.tag + '::' + e.anime.id));
        const extra = [];
        let animeCount = 0;
        for (const entry of matches) {
          if (entry.tag !== null && entry.tag !== 'watching') continue;
          if ((entry.__searchScore || 0) < ORIGIN_CHARACTERS_MIN_SCORE) continue;
          const chars = byOrigin.get(entry.anime.id);
          if (!chars || !chars.length) continue;
          if (++animeCount > ORIGIN_CHARACTERS_MAX_ANIME) break;
          chars.forEach(c => {
            const key = c.tag + '::' + c.anime.id;
            if (present.has(key)) return;
            present.add(key);
            c.__matchedAlias = null;
            c.__searchScore = (entry.__searchScore || 0) - 1;
            extra.push(c);
          });
        }
        return matches.concat(extra.slice(0, ORIGIN_CHARACTERS_MAX_TOTAL));
      }

      function renderResults(query) {
        const cmd = getSlashCommand(query);
        if (cmd) {
          const entries = searchIndex.filter(SLASH_COMMANDS[cmd].filter);
          entries.forEach(e => { e.__matchedAlias = null; });
          // /announced: segue a ordem real da lista Announced Sequels
          // (01, 02, 03...), em vez da ordem do índice de busca.
          if (cmd === '/announced') {
            const annRanks = searchCategoryRankMaps.get('announced');
            const rankOf = e => {
              const r = annRanks && annRanks.get(e.anime);
              return r == null ? Infinity : r;
            };
            entries.sort((a, b) => rankOf(a) - rankOf(b));
          } else if (cmd === '/upcoming') {
            const upcomingRanks = searchCategoryRankMaps.get('upcoming');
            const rankOf = e => {
              const r = upcomingRanks && upcomingRanks.get(e.anime);
              return r == null ? Infinity : r;
            };
            entries.sort((a, b) => rankOf(a) - rankOf(b));
          }
          renderEntries(entries, query);
          return;
        }

        const q = normalize(query);
        const matches = q
          ? searchIndex
              .map(entry => {
                const titleScore = fuzzyMatchScore(query, entry.anime.searchText || entry.anime.title);
                // Também busca pelo malName do 1º item de entry.anime.mal
                // (nome oficial/MAL da 1ª temporada) — só o primeiro, não
                // os das outras temporadas, pra não gerar falsos positivos
                // entre animes diferentes que compartilham palavras no MAL.
                const firstMalName = firstMalNameOf(entry.anime);
                const malScore = firstMalName ? fuzzyMatchScore(query, firstMalName) : 0;
                let score = Math.max(titleScore, malScore);
                entry.__matchedAlias = null;
                // Sem match direto no título? Tenta os nomes alternativos.
                // Valem um pouco menos (x0.9) pra o título real vir primeiro.
                if (score < 700) {
                  altNamesFor(entry).forEach(name => {
                    const aliasScore = Math.round(fuzzyMatchScore(query, name) * 0.9);
                    if (aliasScore > score) {
                      score = aliasScore;
                      entry.__matchedAlias = name;
                    }
                  });
                }
                entry.__searchScore = score;
                return { entry, score };
              })
              .filter(x => x.score > 0)
              .sort((a, b) => b.score - a.score)
              .slice(0, 30)
              .map(x => x.entry)
          : [];

        renderEntries(appendOriginCharacters(matches), query);
      }

      function setActiveResult(idx) {
        const items = searchResults.querySelectorAll('.search-result-item');
        items.forEach(el => el.classList.remove('active'));
        const el = items[idx];
        if (el) {
          el.classList.add('active');
          el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }

      function navigateToFavoriteEpisode(index) {
        // A busca já fornece o índice exato; usa a mesma navegação central
        // das tags do poster lightbox para manter um único comportamento.
        navigateToFavoriteEpisodeIndex(index);
      }

      function selectResult(idx) {
        const entry = currentMatches[idx];
        if (!entry) return;

        rememberSearchQuery(searchInput.value);
        openSearchEntry(entry, categoryForResult(entry));
      }

      function openSearchEntry(entry, targetCategory) {
        window.__posterReturnAfterSearch = null;
        const targetId = entry.anime.id;

        closeSearchDrawer(true);
        searchInput.value = '';
        searchBoxDrawer.classList.remove('has-value');
        resetToCarouselStage();
        updateGhostHint();
        hideSlashCommandList();

        if (entry.tag === 'favep') navigateToFavoriteEpisode(entry.anime.favEpIndex);
        else navigateToAnimeInCategory(targetId, targetCategory);
      }

      // Sugestão sutil dos comandos de barra: enquanto o usuário digita algo
      // que ainda pode virar um dos comandos (ex.: "/", "/a", "/al"...),
      // mostra o restante das letras em itálico apagado logo depois do
      // cursor, tipo o "Digite para Drawer" do menu de comandos do chat.
      const searchGhostHint = document.getElementById('searchGhostHint');

      // Comando sorteado quando o campo tem só "/" — sorteia de novo toda
      // vez que o usuário volta pro "/" sozinho (apaga tudo e digita "/"
      // de novo), pra não mostrar sempre "/all" como sugestão-fantasma.
      let ghostRandomPick = null;
      // Comando atualmente destacado no dropdown por teclado ou mouse.
      // O ghost e o Tab devem seguir este item em vez da sugestão aleatória.
      let keyboardSlashCommand = '';
      // Guarda se a última chamada já estava com o campo em "/" sozinho —
      // assim só sorteamos de novo na TRANSIÇÃO pra esse estado (usuário
      // apagou tudo e digitou "/" de novo), não em toda chamada subsequente
      // enquanto o campo continua só "/" (senão o Tab, que chama essa
      // função de novo, re-sorteava e completava outro comando diferente
      // do que estava sendo mostrado no ghost).
      let wasSlashOnly = false;
      function pickRandomSlashCommand(excludeCommand) {
        const pool = SLASH_COMMAND_LIST;
        if (!pool.length) return null;
        if (pool.length === 1) return pool[0];
        let candidate;
        do {
          candidate = pool[Math.floor(Math.random() * pool.length)];
        } while (candidate === excludeCommand);
        return candidate;
      }

      // Encontra o restante das letras do comando a sugerir. Enquanto o
      // campo é só "/", sorteia um comando aleatório entre todos; assim
      // que o usuário digita mais letras, mantém esse sorteio contanto
      // que ele ainda bata com o que foi digitado — senão cai pro
      // primeiro comando da lista que bater (completude normal).
      function getSlashCommandRemainder(val) {
        if (!val) { ghostRandomPick = null; wasSlashOnly = false; return ''; }
        const lower = val.toLowerCase();
        if (lower[0] !== '/') { ghostRandomPick = null; wasSlashOnly = false; return ''; }

        // Quando há um comando destacado, prioriza-o para a sugestão fantasma
        // e para o Tab, desde que continue compatível com o texto digitado.
        if (keyboardSlashCommand && keyboardSlashCommand.startsWith(lower)) {
          wasSlashOnly = lower === '/';
          return keyboardSlashCommand.length > val.length
            ? keyboardSlashCommand.slice(val.length)
            : '';
        }

        if (lower === '/') {
          // só re-sorteia se AINDA não tínhamos um pick pra essa "sessão"
          // de "/" sozinho (ou seja, é a primeira chamada depois de ter
          // chegado nesse estado) — chamadas repetidas (ex.: Tab logo em
          // seguida) mantêm o mesmo comando já mostrado no ghost.
          if (!wasSlashOnly || !ghostRandomPick) {
            ghostRandomPick = pickRandomSlashCommand(ghostRandomPick);
          }
          wasSlashOnly = true;
        } else {
          wasSlashOnly = false;
          if (!ghostRandomPick || !ghostRandomPick.startsWith(lower)) {
            ghostRandomPick = SLASH_COMMAND_LIST.find(c => c.startsWith(lower)) || null;
          }
        }

        if (!ghostRandomPick || ghostRandomPick.length <= val.length) return '';
        return ghostRandomPick.slice(val.length);
      }

      function updateGhostHint() {
        if (!searchGhostHint) return;
        const val = searchInput.value;
        const remainder = getSlashCommandRemainder(val);
        const isSlash = val[0] === '/';
        if (searchBoxDrawer) searchBoxDrawer.classList.toggle('slash-mode', isSlash);

        searchGhostHint.innerHTML = '';
        if (searchBoxDrawer) searchBoxDrawer.classList.remove('is-preview-ghost');

        if (isSlash) {
          // Overlay que espelha o texto já digitado — o input de verdade
          // fica com o texto transparente (ver .slash-mode no CSS) e é
          // esse overlay que aparece por baixo, só que com a "/" pintada
          // na cor do comando que está batendo (ghostRandomPick, setado
          // dentro de getSlashCommandRemainder logo acima).
          const typedSpan = document.createElement('span');
          typedSpan.className = 'ghost-typed';
          const slashSpan = document.createElement('span');
          slashSpan.className = 'ghost-typed-slash';
          slashSpan.textContent = '/';
          const ghostColorCommand = keyboardSlashCommand && keyboardSlashCommand.startsWith(val.toLowerCase())
            ? keyboardSlashCommand
            : ghostRandomPick;
          const style = ghostColorCommand ? SLASH_COMMAND_STYLE[ghostColorCommand] : null;
          if (style && style.color) slashSpan.style.color = style.color;
          typedSpan.appendChild(slashSpan);
          typedSpan.appendChild(document.createTextNode(val.slice(1)));
          searchGhostHint.appendChild(typedSpan);
        }

        if (remainder) {
          const suggestionSpan = document.createElement('span');
          suggestionSpan.className = 'ghost-suggestion';
          suggestionSpan.textContent = remainder;
          searchGhostHint.appendChild(suggestionSpan);
        }
      }

      // Prévia (hover numa lista no drawer expandido): mostra o comando da
      // lista (ex.: /mecha) apagado na barra, só enquanto o campo está vazio.
      let previewGhostCmd = '';
      window.__setSearchPreviewGhost = function (cmd) {
        if (!searchGhostHint || !searchInput || !searchBoxDrawer) return;
        if (searchInput.value) { previewGhostCmd = ''; return; }
        previewGhostCmd = cmd || '';
        searchGhostHint.innerHTML = '';
        searchBoxDrawer.classList.toggle('is-preview-ghost', !!cmd);
        if (!cmd) return;
        const span = document.createElement('span');
        span.className = 'ghost-preview';
        span.textContent = cmd;
        searchGhostHint.appendChild(span);
      };

      // Dropdown com TODOS os comandos de barra que batem com o que já foi
      // digitado — diferente do ghost hint (que só completa um único
      // comando), aqui o usuário vê e pode escolher entre /all, /ranking,
      // /watching, /planwatch etc.
      const SLASH_COMMAND_DESCRIPTIONS = {
        '/all':         'everyone from the site here',
        '/ranking':     'global ranking',
        '/watching':    'watching now anime',
        '/planwatch':   'plan to watch anime',
        '/romance':     'romance anime',
        '/isekai':      'isekai/reincarnation anime',
        '/sport':       'sport anime',
        '/mecha':       'mecha/cyberpunk anime',
        '/incomplete':  'dropped/on hold animes',
        '/announced':   'anime with annouced sequels',
        '/upcoming':    'new anime coming in the future',
        '/episodes':    'best episodes watched',
        '/characters':  'characters that are peak',
        '/seasons':     'ranked anime seasons and movies'
      };
      // Cor e ícone próprios de cada comando, pra cada linha do dropdown
      // ter identidade visual em vez de tudo cinza igual. As cores das
      // listas de categoria reaproveitam CATEGORY_HOVER_COLOR, pra ficar
      // consistente com a cor usada no drawer de filtros.
      const SLASH_COMMAND_STYLE = {
        '/all':         { color: '#e2e8f0', icon: '<path d="M12 2 2 7l10 5 10-5-10-5Z"></path><path d="m2 17 10 5 10-5"></path><path d="m2 12 10 5 10-5"></path>' },
        '/ranking':     { color: '#f8fafc', icon: '<path d="M8 21h8"></path><path d="M12 17v4"></path><path d="M7 4h10v5a5 5 0 0 1-10 0V4Z"></path><path d="M17 5h2.5a1 1 0 0 1 1 1v1a3 3 0 0 1-3 3"></path><path d="M7 5H4.5a1 1 0 0 0-1 1v1a3 3 0 0 0 3 3"></path>' },
        '/watching':    { color: '#2dd4bf', icon: '<circle cx="12" cy="12" r="10"></circle><path d="M10 8.5v7l6-3.5-6-3.5Z"></path>' },
        '/planwatch':   { color: '#f59e0b', icon: '<path d="M19 21 12 16.5 5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16Z"></path>' },
        '/romance':     { color: CATEGORY_HOVER_COLOR.romance, icon: '<path d="M12 21s-6.7-4.35-9.3-8.2C1 10 1.6 6.6 4.4 5.2 6.6 4.1 9 4.9 12 8c3-3.1 5.4-3.9 7.6-2.8 2.8 1.4 3.4 4.8 1.7 7.6C18.7 16.65 12 21 12 21Z"></path>' },
        '/isekai':      { color: CATEGORY_HOVER_COLOR.isekai, icon: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path><path d="M3 3v5h5"></path><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"></path><path d="M16 16h5v5"></path>' },
        '/sport':       { color: CATEGORY_HOVER_COLOR.sports, icon: '<circle cx="12" cy="12" r="9"></circle><path d="M12 3v18M3 12h18M6 6l12 12M18 6 6 18"></path>' },
        '/mecha':       { color: CATEGORY_HOVER_COLOR.mecha, icon: '<path d="M12 8V4H8"></path><rect x="4" y="8" width="16" height="12" rx="2"></rect><path d="M2 14h2"></path><path d="M20 14h2"></path><path d="M15 13v2"></path><path d="M9 13v2"></path>' },
        '/incomplete':  { color: CATEGORY_HOVER_COLOR.incomplete, icon: '<circle cx="12" cy="12" r="10"></circle><path d="M12 6v6l4 2"></path>' },
        '/announced':   { color: CATEGORY_HOVER_COLOR.announced, icon: '<rect x="3" y="4" width="18" height="17" rx="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line>' },
        '/upcoming':    { color: CATEGORY_HOVER_COLOR.upcoming, icon: '<path d="m12 3 2.6 5.7L21 12l-6.4 3.3L12 21l-2.6-5.7L3 12l6.4-3.3L12 3Z"></path>' },
        '/episodes':    { color: CATEGORY_HOVER_COLOR.favEpisodes, icon: '<rect x="2.5" y="5" width="19" height="13" rx="2"></rect><path d="M8 21h8"></path><path d="M12 18v3"></path>' },
        '/characters':  { color: CATEGORY_HOVER_COLOR.trueCharacters, icon: '<path d="M20 21a8 8 0 0 0-16 0"></path><circle cx="12" cy="8" r="5"></circle>' },
        '/seasons':     { color: CATEGORY_HOVER_COLOR.seasonRanks, icon: '<path d="M12 3v18"></path><path d="M5 7h14"></path><path d="M7 7l-3 6h6L7 7Z"></path><path d="M17 7l-3 6h6l-3-6Z"></path><path d="M8 21h8"></path>' }
      };
      const slashCommandListEl = document.getElementById('slashCommandList');
      const searchDrawerInputWrapEl = document.querySelector('.search-drawer-input-wrap');

      // Calcula, em JS, quanto de altura sobra entre o fim da barra de
      // busca e o fim de fato do drawer — e aplica isso como max-height
      // do dropdown, pra ele "encostar" no final do drawer em vez de
      // parar num valor fixo (vh/px) que ora sobra, ora falta, dependendo
      // do tamanho da tela e de quantos comandos batem com o que foi
      // digitado.
      function updateSlashCommandListHeight() {
        // Preenchimento agora é 100% via CSS: o dropdown vive dentro de
        // .search-stage com "inset: 0", então já ocupa o espaço inteiro
        // até o rodapé do drawer sem depender de cálculo em JS. Função
        // mantida (no-op) só pra não quebrar as chamadas existentes.
      }
      window.addEventListener('resize', () => {
        if (slashCommandListEl && slashCommandListEl.classList.contains('visible')) {
          updateSlashCommandListHeight();
        }
      }, { passive: true });

      function hideSlashCommandList() {
        if (!slashCommandListEl) return;
        slashCommandListEl.innerHTML = '';
        slashCommandListEl.classList.remove('visible');
        slashCommandListEl.style.height = '';
        slashCommandListEl.style.maxHeight = '';
        slashActiveIndex = -1;
        keyboardSlashCommand = '';
        if (searchDrawerInputWrapEl) searchDrawerInputWrapEl.classList.remove('dropdown-open');
      }

      function chooseSlashCommand(cmd) {
        searchInput.value = cmd;
        searchBoxDrawer.classList.add('has-value');
        updateGhostHint();
        hideSlashCommandList();
        searchInput.dispatchEvent(new Event('input'));
        searchInput.focus();
      }

      function renderSlashCommandItemHtml(c, typed) {
        const style = SLASH_COMMAND_STYLE[c] || {};
        const allGradient = c === '/all'
          ? '<defs><linearGradient id="cmd-all-static-rgb" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ff4d6d"></stop><stop offset="34%" stop-color="#facc15"></stop><stop offset="67%" stop-color="#2dd4bf"></stop><stop offset="100%" stop-color="#a78bfa"></stop></linearGradient></defs>'
          : '';
        const iconStroke = c === '/all' ? 'url(#cmd-all-static-rgb)' : 'currentColor';
        // Divide o nome do comando em duas partes: o que o usuário já
        // digitou (ex: "/inco") e o resto (ex: "mplete"). Só a parte já
        // digitada ganha a cor do comando.
        const typedLen = (typed || '').length;
        const typedPart = c.slice(0, typedLen);
        const restPart = c.slice(typedLen);
        const nameHtml = `<span class="cmd-name-typed">${typedPart}</span>${restPart}`;
        return `
          <div class="slash-command-item" data-cmd="${c}" role="option" style="--cmd-color: ${style.color || ''}">
            <svg class="cmd-icon" viewBox="0 0 24 24" fill="none" stroke="${iconStroke}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${allGradient}${style.icon || ''}</svg>
            <span class="cmd-text">
              <span class="cmd-name">${nameHtml}</span>
              <span class="cmd-desc">${SLASH_COMMAND_DESCRIPTIONS[c] || ''}</span>
            </span>
          </div>`;
      }

      function updateSlashCommandList(val) {
        if (!slashCommandListEl) return;
        const lower = (val || '').toLowerCase();
        keyboardSlashCommand = '';
        // Só mostra enquanto o comando ainda não foi completamente digitado
        // (uma vez completo, o próprio resultado da busca já aparece).
        if (!lower.startsWith('/') || SLASH_COMMANDS[lower]) {
          hideSlashCommandList();
          return;
        }
        const matches = SLASH_COMMAND_LIST.filter(c => c.startsWith(lower));
        if (!matches.length) {
          hideSlashCommandList();
          return;
        }

        const html = matches.map(c => renderSlashCommandItemHtml(c, lower)).join('');

        slashCommandListEl.innerHTML = html;
        slashCommandListEl.classList.add('expanded');
        slashCommandListEl.classList.add('visible');
        slashActiveIndex = -1;
        if (searchDrawerInputWrapEl) searchDrawerInputWrapEl.classList.add('dropdown-open');
        updateSlashCommandListHeight();
        // Remede no próximo frame: a classe "dropdown-open" tira o
        // padding-bottom da search-box (ver CSS), o que muda a altura do
        // wrap; medir de novo depois do reflow evita ficar com a medida
        // "velha", de antes dessa mudança de padding, aplicada.
        requestAnimationFrame(updateSlashCommandListHeight);

        slashCommandListEl.querySelectorAll('.slash-command-item').forEach(el => {
          el.addEventListener('mouseenter', () => {
            const items = getVisibleSlashItems();
            const idx = items.indexOf(el);
            if (idx >= 0) setSlashActive(idx);
          });
          el.addEventListener('click', (e) => {
            // click (em vez de mousedown) pra não bloquear a seleção de
            // texto por arraste dentro do item — chooseSlashCommand já
            // devolve o foco pro input no final, então não precisa mais
            // disparar antes do blur.
            e.preventDefault();
            chooseSlashCommand(el.getAttribute('data-cmd'));
          });
        });

      }

      let debounceId = null;
      let slashActiveIndex = -1;

      // Só os itens realmente visíveis (offsetParent !== null).
      function getVisibleSlashItems() {
        if (!slashCommandListEl) return [];
        return Array.from(slashCommandListEl.querySelectorAll('.slash-command-item'))
          .filter(el => el.offsetParent !== null);
      }

      function setSlashActive(index) {
        const items = getVisibleSlashItems();
        if (!items.length) {
          slashActiveIndex = -1;
          keyboardSlashCommand = '';
          updateGhostHint();
          return;
        }
        slashActiveIndex = Math.max(0, Math.min(index, items.length - 1));
        items.forEach((el, i) => el.classList.toggle('active', i === slashActiveIndex));
        keyboardSlashCommand = items[slashActiveIndex].getAttribute('data-cmd') || '';
        updateGhostHint();
        items[slashActiveIndex].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }

      searchInput.addEventListener('input', () => {
        // A edição manual do campo inicia uma nova seleção; as setas vão
        // associar o ghost ao item destacado novamente.
        keyboardSlashCommand = '';
        const val = searchInput.value;
        searchBoxDrawer.classList.toggle('has-value', val.length > 0);
        updateGhostHint();
        updateSlashCommandList(val);
        clearTimeout(debounceId);
        debounceId = setTimeout(() => {
          // Só troca o carrossel pelos resultados quando o usuário já
          // digitou pelo menos MIN_QUERY_LENGTH caracteres (contando sem
          // espaços nas pontas). Antes disso, o carrossel continua ali.
          if (val.trim().length >= MIN_QUERY_LENGTH) {
            if (searchPanelEl) searchPanelEl.classList.add('has-min-query');
            renderResults(val);
          } else {
            resetToCarouselStage();
          }
          saveDrawerStateNow();
        }, 120);
      });

      searchInput.addEventListener('focus', () => {
        updateSlashCommandList(searchInput.value);
      });

      searchInput.addEventListener('blur', () => {
        // pequeno delay pra permitir que o mousedown do item do dropdown
        // dispare antes da lista sumir
        setTimeout(hideSlashCommandList, 120);
      });

      function completePreviewCommand() {
        if (!previewGhostCmd || searchInput.value) return false;
        const cmd = previewGhostCmd;
        previewGhostCmd = '';
        searchInput.value = cmd;
        searchBoxDrawer.classList.add('has-value');
        updateGhostHint();
        searchInput.dispatchEvent(new Event('input'));
        return true;
      }

      // Mesmo com o foco fora do campo (ex.: depois de clicar numa área
      // do drawer), o Tab durante a prévia completa o comando.
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
        if (document.activeElement === searchInput) return;
        if (!previewGhostCmd || !isDrawerOpen) return;
        if (completePreviewCommand()) {
          e.preventDefault();
          searchInput.focus();
        }
      });

      searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          hideSlashCommandList();
          closeSearchDrawer();
          return;
        }
        if (e.key === 'Tab') {
          // Prévia de uma lista na tela: Tab completa o comando mostrado
          // apagado na barra (ex.: /mecha).
          if (completePreviewCommand()) { e.preventDefault(); return; }
          const remainder = getSlashCommandRemainder(searchInput.value);
          if (remainder) {
            e.preventDefault();
            searchInput.value = searchInput.value.toLowerCase() + remainder;
            searchBoxDrawer.classList.add('has-value');
            updateGhostHint();
            searchInput.dispatchEvent(new Event('input'));
            return;
          }
        }

        // Enquanto o dropdown de comandos "/" está aberto, as setas e o
        // Enter navegam nele, não nos resultados de busca por trás.
        const slashOpen = slashCommandListEl && slashCommandListEl.classList.contains('visible');
        if (slashOpen) {
          const items = getVisibleSlashItems();
          if (e.key === 'ArrowDown') {
            if (!items.length) return;
            e.preventDefault();
            setSlashActive(slashActiveIndex < 0 ? 0 : slashActiveIndex + 1);
            return;
          }
          if (e.key === 'ArrowUp') {
            if (!items.length) return;
            e.preventDefault();
            setSlashActive(slashActiveIndex < 0 ? items.length - 1 : slashActiveIndex - 1);
            return;
          }
          if (e.key === 'Enter') {
            if (items.length) {
              e.preventDefault();
              const idx = slashActiveIndex >= 0 ? slashActiveIndex : 0;
              const chosen = items[idx];
              if (chosen) chooseSlashCommand(chosen.getAttribute('data-cmd'));
              return;
            }
          }
        }

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (currentMatches.length) {
            activeIndex = activeIndex < 0
              ? 0
              : Math.min(activeIndex + 1, currentMatches.length - 1);
            setActiveResult(activeIndex);
            return;
          }
          moveSearchHistory(1);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (currentMatches.length && activeIndex >= 0) {
            activeIndex = Math.max(activeIndex - 1, 0);
            setActiveResult(activeIndex);
            return;
          }
          moveSearchHistory(-1);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          if (activeIndex >= 0 && currentMatches[activeIndex]) {
            selectResult(activeIndex);
          } else if (currentMatches.length) {
            selectResult(0);
          }
        }
      });

      searchClearBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        searchInput.value = '';
        searchBoxDrawer.classList.remove('has-value');
        resetToCarouselStage();
        updateGhostHint();
        hideSlashCommandList();
        searchInput.focus();
        saveDrawerStateNow();
      });

      // Expõe para o handler global de Escape/clique-fora poder fechar este drawer também,
      // e para o switchDrawerTab poder focar o input ao trocar de aba pelo próprio drawer.
      window.__closeSearchDrawer = () => { if (isSearchTabOpen()) closeSearchDrawer(); };
      window.__isSearchOpen = isSearchTabOpen;
      // IMPORTANTE: focar o campo de busca ENQUANTO o painel ainda está no
      // meio da animação de abrir (transform ainda em transição) é o que
      // fazia o navegador (principalmente no celular) desenhar o cursor de
      // texto "grudado" na posição errada, flutuando por cima do resto da
      // página, inclusive depois do painel já ter fechado. Um delay fixo
      // (setTimeout) é um chute que pode cair no meio da transição CSS.
      // Em vez disso, esperamos o evento "transitionend" real do painel
      // (ou um fallback de segurança) e SÓ ENTÃO focamos — e só se o
      // painel ainda estiver de fato aberto e visível naquele momento.
      let searchFocusPending = false;
      window.__onSearchTabActive = () => {
        const drawerEl = document.getElementById('categoryDrawer');
        if (!drawerEl || searchFocusPending) return;
        searchFocusPending = true;

        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          searchFocusPending = false;
          drawerEl.removeEventListener('transitionend', onTransitionEnd);
          if (drawerEl.classList.contains('show')) {
            searchInput.focus();
          }
        };
        const onTransitionEnd = (e) => {
          if (e.target === drawerEl && e.propertyName === 'transform') finish();
        };
        drawerEl.addEventListener('transitionend', onTransitionEnd);
        // Fallback: se por algum motivo o transitionend não disparar
        // (ex.: "reduzir movimento" ativado no sistema), foca mesmo assim
        // depois de um tempo generoso, sempre revalidando se ainda está aberto.
        setTimeout(finish, 320);
      };
      window.__cancelPendingSearchFocus = () => {
        searchFocusPending = false;
      };

      resetToCarouselStage();
    }

    // ── Fecha o drawer ao clicar fora dele ──
    // Usa o alvo do "mousedown" (início do clique/arrasto), não o do
    // "click" (que reflete onde o mouse soltou). Isso evita fechar o
    // drawer quando o usuário está selecionando texto da busca rápido
    // demais (ex.: arrastando da direita pra esquerda) e o cursor acaba
    // saindo por cima da área do drawer no momento de soltar o botão.
    let pointerDownInsideDrawer = false;
    document.addEventListener('mousedown', (e) => {
      pointerDownInsideDrawer = !!(
        e.target.closest('.filter-wrapper') ||
        e.target.closest('.category-drawer') ||
        e.target.closest('.search-wrapper')
      );
    }, true);

    document.addEventListener('click', (e) => {
      if (pointerDownInsideDrawer) return;
      if (!e.target.closest('.filter-wrapper') && !e.target.closest('.category-drawer') && !e.target.closest('.search-wrapper')) {
        closeDrawer();
      }
    });

    // ── +/- da barra de progresso (Watching Now) ──
    // Clique rápido continua alterando 1 episódio. Ao SEGURAR o botão,
    // começa a repetir depois de um pequeno atraso e acelera gradualmente.
    // A atualização continua sendo feita só naquele card, sem re-renderizar
    // a lista inteira, para manter o scroll e a resposta instantânea.
    function changeWatchProgress(btn, direction) {
      if (!btn || btn.disabled) return false;

      const animeId = btn.getAttribute('data-anime-id');
      if (!animeId) return false;

      const totRaw = btn.getAttribute('data-tot');
      const tot = totRaw !== null ? parseInt(totRaw, 10) : null;
      const isIndeterminate = tot === null || !Number.isFinite(tot);

      const anime = watchingData.find(a => a.id === animeId);
      const base = anime ? parseWatchProgress(anime) : null;
      const baseCur = base ? base.cur : 0;
      const override = getWatchProgressOverride(animeId);
      const current = override !== null ? override : baseCur;

      const next = direction > 0
        ? (isIndeterminate ? current + 1 : Math.min(tot, current + 1))
        : Math.max(0, current - 1);

      // Já chegou no limite: não há mais nada para alterar.
      if (next === current) return false;

      setWatchProgressOverride(animeId, next);

      const card = btn.closest('.anime-item');
      if (card) {
        const label = card.querySelector('.watch-progress-label');
        const incBtn = card.querySelector('.watch-progress-inc');
        const decBtn = card.querySelector('.watch-progress-dec');

        if (isIndeterminate) {
          if (label) label.textContent = `${next}/-`;
        } else {
          const fill = card.querySelector('.watch-progress-fill');
          const pct = Math.max(0, Math.min(100, (next / tot) * 100));
          if (fill) fill.style.width = pct + '%';

          const isCompleted = next >= tot;
          if (label) {
            if (isCompleted) {
              label.textContent = 'COMPLETED';
            } else {
              const seasonRel = anime ? getSeasonRelativeProgress(anime, next) : null;
              label.innerHTML = seasonRel
                ? `${seasonRel.withinCur}/${seasonRel.seasonTot}<span class="watch-progress-label-total">${next}/${tot}</span>`
                : `${next}/${tot}`;
            }
            label.classList.toggle('watch-progress-label--completed', isCompleted);
          }

          if (incBtn) incBtn.disabled = isCompleted;
        }

        if (decBtn) decBtn.disabled = next <= 0;
      }

      return true;
    }

    // Clique normal = +/- 1 episódio.
    // Quando houve repetição por hold, o click gerado ao soltar é ignorado
    // para não acrescentar mais um episódio acidentalmente.
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('.watch-progress-inc, .watch-progress-dec');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();

      if (btn.dataset.holdConsumed === '1') {
        delete btn.dataset.holdConsumed;
        return;
      }

      changeWatchProgress(btn, btn.classList.contains('watch-progress-inc') ? 1 : -1);
    });

    // Segurar = repetição acelerada.
    // 0–420 ms: ainda conta como clique normal.
    // Depois disso começa em ~125 ms por episódio e acelera até ~42 ms.
    let watchProgressHold = null;

    function stopWatchProgressHold() {
      if (!watchProgressHold) return;
      clearTimeout(watchProgressHold.startTimer);
      clearTimeout(watchProgressHold.repeatTimer);

      if (watchProgressHold.didRepeat && watchProgressHold.btn) {
        watchProgressHold.btn.dataset.holdConsumed = '1';
        // Segurança: caso o navegador não gere click depois do pointerup,
        // remove a flag sozinho para não engolir um clique futuro.
        const heldBtn = watchProgressHold.btn;
        setTimeout(() => {
          if (heldBtn.dataset.holdConsumed === '1') delete heldBtn.dataset.holdConsumed;
        }, 500);
      }

      watchProgressHold = null;
    }

    function scheduleWatchProgressRepeat() {
      if (!watchProgressHold) return;

      const state = watchProgressHold;
      if (!state.btn.isConnected || state.btn.disabled) {
        stopWatchProgressHold();
        return;
      }

      const changed = changeWatchProgress(state.btn, state.direction);
      if (!changed) {
        stopWatchProgressHold();
        return;
      }

      state.didRepeat = true;
      state.repeatCount += 1;

      // Aceleração progressiva: 125ms -> 42ms conforme continua segurando.
      const delay = Math.max(42, 125 - state.repeatCount * 7);
      state.repeatTimer = setTimeout(scheduleWatchProgressRepeat, delay);
    }

    document.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest('.watch-progress-inc, .watch-progress-dec');
      if (!btn || btn.disabled) return;

      // Só botão principal do mouse; touch/pen também entram normalmente.
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      stopWatchProgressHold();

      watchProgressHold = {
        btn,
        pointerId: e.pointerId,
        direction: btn.classList.contains('watch-progress-inc') ? 1 : -1,
        didRepeat: false,
        repeatCount: 0,
        startTimer: null,
        repeatTimer: null,
      };

      // Captura o pointer para continuar recebendo o pointerup mesmo se o
      // cursor/dedo sair alguns pixels do botão enquanto ele está segurado.
      try { btn.setPointerCapture(e.pointerId); } catch (_) {}

      watchProgressHold.startTimer = setTimeout(() => {
        if (!watchProgressHold || watchProgressHold.btn !== btn) return;
        scheduleWatchProgressRepeat();
      }, 420);
    }, { passive: true });

    document.addEventListener('pointerup', stopWatchProgressHold, true);
    document.addEventListener('pointercancel', stopWatchProgressHold, true);
    window.addEventListener('blur', stopWatchProgressHold);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') stopWatchProgressHold();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeDrawer();
      }
    });

    // Ctrl+F (ou Cmd+F no Mac) abre a busca do site em vez do "find" nativo do navegador.
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        e.stopPropagation();
        const posterLightbox = document.getElementById('posterLightbox');
        if (posterLightbox?.classList.contains('open')) {
          document.getElementById('posterLightboxClose')?.click();
        }
        openDrawer('search', { focus: true });
      }
    });

    // Com o drawer aberto, a tecla "/" vai direto pra barra de pesquisa
    // (aba Search) e já digita a "/" lá, abrindo os comandos (/romance,
    // /isekai...). Se o foco já estiver num campo de texto, não interfere.
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!isDrawerOpen) return;
      const t = e.target;
      const tag = (t && t.tagName) || '';
      if (t && (t.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')) return;
      const input = document.getElementById('searchDrawerInput');
      if (!input) return;
      e.preventDefault();
      switchDrawerTab('search', { focus: false });
      input.focus();
      input.value = '/';
      try { input.setSelectionRange(1, 1); } catch (err) {}
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Com o drawer aberto, "T" ou "F" expande/recolhe o drawer (o mesmo botão
    // de Expand/Collapse). Não interfere se o foco estiver num campo de texto.
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat) return;
      const k = (e.key || '').toLowerCase();
      if (k !== 't' && k !== 'f') return;
      if (!isDrawerOpen) return;
      // Desktop: o drawer não recolhe mais, então T/F não fazem nada.
      if (window.matchMedia('(min-width: 1024px)').matches) return;
      const t = e.target;
      const tag = (t && t.tagName) || '';
      if (t && (t.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')) return;
      // O botão de expandir só existe no desktop.
      if (!drawerExpandBtn || drawerExpandBtn.offsetParent === null) return;
      e.preventDefault();
      setDrawerExpanded(!drawer.classList.contains('expanded'), true);
    });

    const ARROW_NAV_ORDER = ['plan', 'watching', 'all'];
    const MOBILE_SWIPE_NAV_ORDER = ['all', 'watching', 'plan'];

    function switchCategory(step, navigationOrder = ARROW_NAV_ORDER) {
      if (window.__isReleaseCalendarMode && window.__isReleaseCalendarMode()) {
        window.__setReleaseCalendarMode(false, { keepScroll: true });
      }

      const idx = navigationOrder.indexOf(currentCategory);
      const base = idx === -1 ? 0 : idx;
      const nextIdx = (base + step + navigationOrder.length) % navigationOrder.length;
      const mode = navigationOrder[nextIdx];
      if (mode === currentCategory) return;

      currentCategory = mode;

      // Quando a troca de lista acontece pelas setas ou pelo swipe com o
      // drawer aberto, mantém a aba e o título do drawer sincronizados
      // com a nova categoria. Sem isso, por exemplo, Watching Now podia
      // continuar mostrando o título da aba Ranks.
      if (isDrawerOpen) {
        const nextDrawerTab = MODE_TAB[mode] || 'ranks';
        const activeDrawerTab = drawerTabs.find(t => t.classList.contains('active'));
        const activeDrawerTabName = activeDrawerTab?.getAttribute('data-tab') || '';
        if (activeDrawerTabName !== nextDrawerTab) {
          switchDrawerTab(nextDrawerTab, { focus: false });
        } else if (drawerTitleEl && DRAWER_TAB_TITLES[nextDrawerTab]) {
          drawerTitleEl.textContent = DRAWER_TAB_TITLES[nextDrawerTab];
        }
      }

      try {
        const kS = 'myanimerank_scrollY_' + currentCategory;
        const kE = 'myanimerank_expanded_' + currentCategory;
        localStorage.removeItem(kS);
        sessionStorage.removeItem(kS);
        localStorage.removeItem(kE);
        sessionStorage.removeItem(kE);
      } catch(e) {}

      __forcedSlideDir = step > 0 ? 1 : -1;
      render();
      window.scrollTo({ top: 0, behavior: 'instant' });
    }

    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      const isEditable = e.target && (e.target.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA');
      if (isEditable) return;

      const lightboxEl = document.getElementById('posterLightbox');
      if (lightboxEl && lightboxEl.classList.contains('open')) return;

      // Com um ano selecionado (All Animes, desktop), ←/→ trocam de ano em
      // vez de trocar de lista. Nas pontas (primeiro/último ano) não faz nada.
      // Coming Soon com um período selecionado: ←/→ trocam de período (com loop).
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && isPeriodFilterActive()) {
        e.preventDefault();
        if (document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('year-chip')) document.activeElement.blur();
        const keys = getAnnouncedPeriodList().map(p => p.key);
        const step = e.key === 'ArrowRight' ? 1 : -1;
        const cur = keys.indexOf(__selectedPeriod);
        if (keys.length > 1) setSelectedPeriod(keys[(cur + step + keys.length) % keys.length], step);
        return;
      }

      // Tramas (Isekai): Shift + ←/→ percorrem as tramas (com loop; sem trama
      // escolhida, começa pela primeira/última). Com só a trama filtrada (sem
      // ano), ←/→ sozinhos também funcionam, igual ao ano.
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.ctrlKey && !e.metaKey && !e.altKey
          && isPlotFilterAvailable() && (e.shiftKey || (isPlotFilterActive() && !isYearFilterActive()))) {
        const plotKeys = getPlotList().filter(p => p.count > 0).map(p => p.key);
        if (plotKeys.length) {
          e.preventDefault();
          if (document.activeElement && document.activeElement.classList && (document.activeElement.classList.contains('year-chip') || document.activeElement.classList.contains('plot-chip'))) document.activeElement.blur();
          const step = e.key === 'ArrowRight' ? 1 : -1;
          const cur = plotKeys.indexOf(__selectedPlot);
          const next = cur === -1
            ? (step > 0 ? 0 : plotKeys.length - 1)
            : (cur + step + plotKeys.length) % plotKeys.length;
          if (plotKeys.length > 1 || cur === -1) setSelectedPlot(plotKeys[next], step);
          return;
        }
      }

      // SELETOR DE STUDIOS DESATIVADO (atalho de teclado)
      // // Estúdios: Shift + ←/→ percorrem os estúdios da lista (com loop; sem
      // // estúdio escolhido, começa pelo primeiro/último). Com só o estúdio
      // // filtrado (sem ano), ←/→ sozinhos também funcionam, igual ao ano.
      // if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.ctrlKey && !e.metaKey && !e.altKey
      //     && isStudioFilterAvailable() && (e.shiftKey || (isStudioFilterActive() && !isYearFilterActive()))) {
      //   const studioKeys = getStudioList().map(st => st.key);
      //   if (studioKeys.length) {
      //     e.preventDefault();
      //     if (document.activeElement && document.activeElement.classList && (document.activeElement.classList.contains('year-chip') || document.activeElement.classList.contains('studio-chip'))) document.activeElement.blur();
      //     const step = e.key === 'ArrowRight' ? 1 : -1;
      //     const cur = studioKeys.indexOf(__selectedStudio);
      //     const next = cur === -1
      //       ? (step > 0 ? 0 : studioKeys.length - 1)
      //       : (cur + step + studioKeys.length) % studioKeys.length;
      //     if (studioKeys.length > 1 || cur === -1) setSelectedStudio(studioKeys[next], step);
      //     return;
      //   }
      // }

      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && isYearFilterActive()) {
        e.preventDefault();
        if (document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('year-chip')) document.activeElement.blur();
        const years = getYearList().map(([y]) => y);
        const step = e.key === 'ArrowRight' ? 1 : -1;
        const cur = years.indexOf(__selectedYear);
        // Loop: depois do último ano volta pro primeiro (e vice-versa),
        // mantendo a direção da animação igual à da seta.
        const next = (cur + step + years.length) % years.length;
        if (years.length > 1) setSelectedYear(years[next], step);
        return;
      }

      const isMobileListNavigation = window.matchMedia('(max-width: 760px)').matches;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        switchCategory(1, isMobileListNavigation ? MOBILE_SWIPE_NAV_ORDER : ARROW_NAV_ORDER);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        switchCategory(-1, isMobileListNavigation ? MOBILE_SWIPE_NAV_ORDER : ARROW_NAV_ORDER);
      }
    });

    // ── ↑/↓ percorrem todas as listas (com o drawer fechado ou aberto), na ordem em
    // que aparecem no drawer (All → Romance → Isekai → Sport → Mecha →
    // Watching → Plan → Incomplete → Announced → Upcoming → Peak Episodes →
    // True Characters → volta pro All, e o inverso ao subir). ──
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;

      const t = e.target;
      const tag = (t && t.tagName) || '';
      if (t && (t.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')) return;

      const lightboxEl = document.getElementById('posterLightbox');
      if (lightboxEl && lightboxEl.classList.contains('open')) return;

      const order = drawerItems.map(el => el.getAttribute('data-mode')).filter(Boolean);
      if (order.length < 2) return;

      e.preventDefault();

      const idx = order.indexOf(currentCategory);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const nextIdx = idx === -1
        ? (step > 0 ? 0 : order.length - 1)
        : (idx + step + order.length) % order.length;
      const mode = order[nextIdx];
      if (!mode || mode === currentCategory) return;

      if (window.__isReleaseCalendarMode && window.__isReleaseCalendarMode()) {
        window.__setReleaseCalendarMode(false, { keepScroll: true });
      }

      currentCategory = mode;

      // Mantém a aba do drawer (Ranks/Lists) em sincronia com a lista nova.
      const nextTab = MODE_TAB[mode] || 'ranks';
      const activeTabEl = isDrawerOpen ? drawerTabs.find(tb => tb.classList.contains('active')) : null;
      if (activeTabEl && activeTabEl.getAttribute('data-tab') !== nextTab
          && activeTabEl.getAttribute('data-tab') !== 'search') {
        switchDrawerTab(nextTab, { focus: false });
      }

      try {
        const kS = 'myanimerank_scrollY_' + currentCategory;
        const kE = 'myanimerank_expanded_' + currentCategory;
        localStorage.removeItem(kS);
        sessionStorage.removeItem(kS);
        localStorage.removeItem(kE);
        sessionStorage.removeItem(kE);
      } catch (err) {}

      render();
      // O drawer trava o body na posição atual; ao fechar ele restaura
      // __scrollLockY. Zera pra a nova lista abrir no topo.
      if (isDrawerOpen && drawerUsesScrollLock) __scrollLockY = 0;
      else window.scrollTo({ top: 0, behavior: 'instant' });

      const selectedEl = isDrawerOpen ? drawerItems.find(el => el.getAttribute('data-mode') === mode) : null;
      if (selectedEl) selectedEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });

    document.addEventListener('mousedown', () => document.body.classList.add('using-mouse'));
    document.addEventListener('keydown', () => document.body.classList.remove('using-mouse'));

    // ── Navegação por swipe (mobile) — equivalente às setas esquerda/direita ──
    (function initSwipeNavigation() {
      let touchStartX = 0;
      let touchStartY = 0;
      let touchStartTime = 0;
      let swiping = false;

      const mobileSwipeOnly = () => window.matchMedia('(max-width: 760px)').matches;

      const SWIPE_MIN_DISTANCE = 60;   // px mínimos no eixo X
      const SWIPE_MAX_OFF_AXIS = 60;   // tolerância no eixo Y
      const SWIPE_MAX_TIME = 600;      // ms

      document.addEventListener('touchstart', (e) => {
        // No desktop a troca de listas é exclusivamente pelas setas do
        // teclado, mesmo em trackpads ou telas que emulem touch.
        if (!mobileSwipeOnly()) { swiping = false; return; }
        swiping = false;
        if (e.target.closest('.category-drawer') || e.target.closest('.filter-wrapper') || e.target.closest('.fav-ep-media') || e.target.closest('.year-filter-bar') || e.target.closest('.poster-lightbox-zoom.open')) return;
        const lightboxEl = document.getElementById('posterLightbox');
        if (lightboxEl && lightboxEl.classList.contains('open')) return;
        if (e.touches.length !== 1) return;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        touchStartTime = Date.now();
        swiping = true;
      }, { passive: true });

      document.addEventListener('touchend', (e) => {
        if (!mobileSwipeOnly()) { swiping = false; return; }
        if (!swiping) return;
        swiping = false;

        const lightboxEl = document.getElementById('posterLightbox');
        if (lightboxEl && lightboxEl.classList.contains('open')) return;

        const touch = e.changedTouches[0];
        const dx = touch.clientX - touchStartX;
        const dy = touch.clientY - touchStartY;
        const dt = Date.now() - touchStartTime;

        if (dt > SWIPE_MAX_TIME) return;
        if (Math.abs(dy) > SWIPE_MAX_OFF_AXIS) return;
        if (Math.abs(dx) < SWIPE_MIN_DISTANCE) return;

        if (dx < 0) {
          switchCategory(1, MOBILE_SWIPE_NAV_ORDER);  // esquerda: All → Watching → Plan
        } else {
          switchCategory(-1, MOBILE_SWIPE_NAV_ORDER); // direita: ciclo inverso
        }
      }, { passive: true });
    })();

    function saveScrollPositionNow() {
      try {
        // Com lightbox/drawer aberto o body fica position:fixed e o
        // window.scrollY vira 0. Salvar esse 0 era o que jogava a página
        // pro topo depois de um reload. Nesse caso salva a posição real
        // guardada pela trava de scroll.
        const bodyLocked = document.body.style.position === 'fixed';
        const y = bodyLocked ? __scrollLockY : (window.scrollY || window.pageYOffset || 0);
        const key = 'myanimerank_scrollY_' + currentCategory;
        sessionStorage.setItem(key, String(y));
        localStorage.setItem(key, String(y));
      } catch (e) {}
    }

    let __scrollSaveTimeout = null;
    function saveScrollPosition() {
      // localStorage é síncrono. Gravar a cada 150 ms enquanto a roda do
      // mouse está em movimento causava pequenas pausas; agora a gravação
      // acontece somente depois que a rolagem sossega.
      if (__scrollSaveTimeout) clearTimeout(__scrollSaveTimeout);
      __scrollSaveTimeout = setTimeout(() => {
        saveScrollPositionNow();
        __scrollSaveTimeout = null;
      }, 240);
    }

    // Eventos de saída/recarregamento da página: salvam IMEDIATAMENTE (sem
    // debounce), pois a página pode fechar/recarregar antes do timeout do
    // debounce disparar, o que fazia a posição às vezes não ser salva.
    window.addEventListener('beforeunload', saveScrollPositionNow, { passive: true });
    window.addEventListener('pagehide', saveScrollPositionNow, { passive: true });
    window.addEventListener('beforeunload', saveDrawerStateNow, { passive: true });
    window.addEventListener('pagehide', saveDrawerStateNow, { passive: true });
    window.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        saveScrollPositionNow();
        saveDrawerStateNow();
      }
    });
    // Scroll contínuo: mantém o debounce para não gravar no storage a cada frame.
    window.addEventListener('scroll', saveScrollPosition, { passive: true });

    function updateURLForCategory(mode) {
      try {
        const slug = hashMap[mode] || '';
        const newUrl = slug
          ? `${location.pathname}${location.search}#${slug}`
          : `${location.pathname}${location.search}`;
        history.replaceState(null, '', newUrl);
      } catch (e) {}
    }

    let __cancelScrollRestore = null;
    function restoreScrollPosition() {
      if (__cancelScrollRestore) __cancelScrollRestore();
      try {
        const key = 'myanimerank_scrollY_' + currentCategory;
        const saved = sessionStorage.getItem(key) || localStorage.getItem(key);
        const y = Math.max(0, parseInt(saved, 10) || 0);
        if (!y) return;
        const category = currentCategory;
        let frame = 0, attempts = 0, stopped = false;
        const stop = () => {
          stopped = true;
          cancelAnimationFrame(frame);
          ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach(type => window.removeEventListener(type, stop, true));
          __cancelScrollRestore = null;
        };
        __cancelScrollRestore = stop;
        ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach(type => window.addEventListener(type, stop, { capture: true, passive: true }));
        const restore = () => {
          if (stopped || currentCategory !== category) { stop(); return; }
          window.scrollTo({ top: y, behavior: 'instant' });
          attempts++;
          if (attempts >= 4 || (attempts >= 2 && Math.abs(window.scrollY - y) < 2)) { stop(); return; }
          frame = requestAnimationFrame(restore);
        };
        restore();
      } catch (e) { if (__cancelScrollRestore) __cancelScrollRestore(); }
    }


    // ── Restauração da tela depois de um reload ──
    // Reload (F5 ou live reload ao trocar uma imagem) mantém: scroll,
    // lightbox aberto (anime + scroll interno), drawer (aba + busca) e o
    // modo calendário. Abrir o site "do zero" continua começando limpo.
    const LIGHTBOX_STATE_KEY = 'myanimerank_lightboxState';
    const CALENDAR_STATE_KEY = 'myanimerank_calendarMode';

    function isReloadNavigation() {
      try {
        const nav = performance.getEntriesByType('navigation')[0];
        return !!nav && (nav.type === 'reload' || nav.type === 'back_forward');
      } catch (e) { return false; }
    }

    function saveCalendarStateNow() {
      try {
        const on = !!(window.__isReleaseCalendarMode && window.__isReleaseCalendarMode());
        sessionStorage.setItem(CALENDAR_STATE_KEY, on ? '1' : '0');
      } catch (e) {}
    }
    window.addEventListener('beforeunload', saveCalendarStateNow, { passive: true });
    window.addEventListener('pagehide', saveCalendarStateNow, { passive: true });

    function restoreCalendarState() {
      try {
        const on = sessionStorage.getItem(CALENDAR_STATE_KEY) === '1';
        sessionStorage.removeItem(CALENDAR_STATE_KEY);
        if (on && isReloadNavigation() && window.__setReleaseCalendarMode) {
          window.__setReleaseCalendarMode(true, { keepScroll: true });
        }
      } catch (e) {}
    }

    function restoreLightboxState() {
      let st = null;
      try {
        const raw = sessionStorage.getItem(LIGHTBOX_STATE_KEY);
        sessionStorage.removeItem(LIGHTBOX_STATE_KEY);
        if (!raw || !isReloadNavigation()) return;
        st = JSON.parse(raw);
      } catch (e) { return; }
      if (!st || !st.id) return;

      if (st.category && st.category !== currentCategory) {
        currentCategory = st.category === 'upcoming' ? 'announced' : st.category;
        render();
      }

      let triedExpand = false;
      const findCard = () => {
        const list = document.getElementById('animeRankingList');
        if (!list) return null;
        return Array.from(list.querySelectorAll('.anime-item')).find(it => it.id === st.id) || null;
      };
      const tryOpen = (attemptsLeft) => {
        const card = findCard();
        if (!card) {
          // Card ainda escondido (lista recolhida): expande uma vez.
          if (!triedExpand && typeof window.triggerExpand === 'function') {
            triedExpand = true;
            window.triggerExpand().then(() => tryOpen(attemptsLeft));
            return;
          }
          if (attemptsLeft > 0) setTimeout(() => tryOpen(attemptsLeft - 1), 80);
          return;
        }
        if (typeof window.__openPosterLightboxForAnime !== 'function') return;
        // Restaura o modo antes de abrir o anime: assim o layout alternativo
        // já entra ativo e as setas continuam pulando obras sem assets próprios.
        if (typeof window.__setAlternativeOnlyNavigationMode === 'function') {
          window.__setAlternativeOnlyNavigationMode(!!st.altOnlyNavigation);
        }
        if (__cancelScrollRestore) __cancelScrollRestore();
        // Volta pra posição de antes e só então abre (o lightbox trava o
        // body na posição atual; é pra ela que ele volta ao fechar).
        window.scrollTo({ top: st.scrollY || 0, behavior: 'instant' });
        requestAnimationFrame(() => {
          window.__openPosterLightboxForAnime(card);
          requestAnimationFrame(() => {
            const fig = document.querySelector('#posterLightbox .poster-lightbox-figure');
            if (fig && st.figScroll) fig.scrollTop = st.figScroll;
          });
        });
      };
      setTimeout(() => tryOpen(8), 150);
    }

    // ── Calendário semanal de lançamentos ──
    function initReleaseCalendar() {
      const calendarBtn = document.getElementById('calendarBtn');
      const calendarView = document.getElementById('releaseCalendarView');
      const pageTitleEl = document.getElementById('pageTitle');
      if (!calendarBtn || !calendarView || !pageTitleEl) return;

      const baseDayOrder = [
        { key: 'monday', label: 'Monday' },
        { key: 'tuesday', label: 'Tuesday' },
        { key: 'wednesday', label: 'Wednesday' },
        { key: 'thursday', label: 'Thursday' },
        { key: 'friday', label: 'Friday' },
        { key: 'saturday', label: 'Saturday' },
        { key: 'sunday', label: 'Sunday' },
      ];

      const jsDayToKey = {
        0: 'sunday',
        1: 'monday',
        2: 'tuesday',
        3: 'wednesday',
        4: 'thursday',
        5: 'friday',
        6: 'saturday',
      };

      const calendarIconSvg = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="2"></rect>
          <path d="M16 3v4M8 3v4M3 10h18"></path>
          <path d="M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01"></path>
        </svg>
      `;

      const closeIconSvg = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18"></path>
        </svg>
      `;

      let calendarMode = false;

      function escapeCalendarHtml(value) {
        return String(value ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#039;');
      }

function getCalendarItems() {
        return (typeof rawReleaseCalendarData !== 'undefined' && Array.isArray(rawReleaseCalendarData))
          ? rawReleaseCalendarData.filter(item => item && item.releaseDay)
          : [];
      }

      function getRotatedDayOrder(todayKey) {
        const startIndex = baseDayOrder.findIndex(day => day.key === todayKey);
        if (startIndex < 0) return baseDayOrder;
        return [
          ...baseDayOrder.slice(startIndex),
          ...baseDayOrder.slice(0, startIndex),
        ];
      }

      function renderReleaseCalendar() {
        const items = getCalendarItems();
        const todayKey = jsDayToKey[new Date().getDay()];
        const dayOrder = getRotatedDayOrder(todayKey);
        const groups = {};

        baseDayOrder.forEach(day => { groups[day.key] = []; });

        items.forEach(item => {
          if (groups[item.releaseDay]) groups[item.releaseDay].push(item);
        });

        calendarView.innerHTML = dayOrder
          .filter(day => (groups[day.key] || []).length > 0)
          .map(day => {
            const dayItems = groups[day.key];

            const cards = dayItems.map(calendarItem => {
              const sourceAnime =
                (typeof watchingData !== 'undefined' && Array.isArray(watchingData)
                  ? watchingData.find(anime => anime.id === calendarItem.id)
                  : null) || calendarItem;

              const anime = { ...sourceAnime, ...calendarItem };
              let cardHtml = createAnimeCard(anime, 'watching', null);

              // Evita IDs duplicados enquanto o calendário está aberto e
              // guarda o anime real como destino do clique.
              cardHtml = cardHtml.replace(
                `id="${escapeCalendarHtml(anime.id)}"`,
                `id="calendar-${escapeCalendarHtml(anime.id)}" data-calendar-target="${escapeCalendarHtml(anime.id)}"`
              );

              return cardHtml;
            }).join('');

            return `
              <section class="release-day-section" data-release-day="${day.key}">
                <div class="release-day-header">
                  <h2 class="release-day-name">${day.label}</h2>
                  <span class="release-day-line" aria-hidden="true"></span>
                </div>
                <ol class="ranking mode-true-characters release-calendar-list">${cards}</ol>
              </section>
            `;
          }).join('');

        if (typeof initPosterImages === 'function') initPosterImages();
        if (typeof initAnnounceStrips === 'function') initAnnounceStrips();
      }

      function setCalendarMode(enabled, options = {}) {
        if (calendarBtn.disabled) return;
        calendarMode = !!enabled;
        document.body.classList.toggle('release-calendar-mode', calendarMode);
        calendarBtn.classList.toggle('active', calendarMode);
        calendarBtn.setAttribute('aria-pressed', calendarMode ? 'true' : 'false');
        const calendarTooltip = calendarMode ? 'Close' : 'Seasonal Anime Calendar';
        calendarBtn.setAttribute('data-tooltip', calendarTooltip);
        calendarBtn.setAttribute('title', calendarTooltip);
        calendarBtn.setAttribute('aria-label', calendarTooltip);
        calendarBtn.innerHTML = calendarMode ? closeIconSvg : calendarIconSvg;

        // Mantém o quinto atalho do menu inferior sincronizado com o
        // estado do calendário quando ele é aberto ou fechado.
        if (typeof updateMobileBottomNav === 'function') updateMobileBottomNav();

        calendarView.hidden = !calendarMode;
        calendarView.setAttribute('aria-hidden', calendarMode ? 'false' : 'true');

        if (calendarMode) {
          pageTitleEl.innerText = 'anime release calendar';
          renderReleaseCalendar();
          if (!options.keepScroll) {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        } else {
          updatePageTexts();
        }

        if (window.__refreshScrollFab) {
          requestAnimationFrame(() => window.__refreshScrollFab());
        }
      }

      calendarBtn.addEventListener('click', () => setCalendarMode(!calendarMode));

      calendarView.addEventListener('click', (e) => {
        const card = e.target.closest('.anime-item[data-calendar-target]');
        if (!card || !calendarView.contains(card)) return;

        e.preventDefault();
        e.stopPropagation();

        const animeId = card.getAttribute('data-calendar-target');
        if (!animeId) return;

        setCalendarMode(false, { keepScroll: true });

        // Reaproveita o mesmo fluxo robusto da busca e das tags. Ele
        // expande a Watching Now se necessário, encontra o card real e
        // continua corrigindo a posição enquanto o calendário fecha.
        navigateToAnimeInCategory(animeId, 'watching');
      });

      window.__refreshReleaseCalendar = renderReleaseCalendar;
      window.__setReleaseCalendarMode = setCalendarMode;
      window.__isReleaseCalendarMode = () => calendarMode;
    }


    currentCategory = getModeFromHash() || 'all';

    updateDrawerCounts();
    setupFirstVisitButtonState();
    createDrawerController();
    initSearch();
    render();

    // Trocar entre desktop e mobile (F12 / girar o celular / redimensionar)
    // sem precisar dar F5: ao cruzar o limite, refaz a lista para usar as
    // imagens do tamanho certo, mantendo a posição de rolagem.
    (function watchViewportMode() {
      const mqCards = window.matchMedia('(max-width: 600px)');
      const mqLite = window.matchMedia('(max-width: 760px)');
      const onLiteChange = () => { __MOBILE_LITE = mqLite.matches; };
      let pending = 0;
      const onCardsChange = () => {
        cancelAnimationFrame(pending);
        pending = requestAnimationFrame(() => {
          const y = window.scrollY;
          render();
          window.scrollTo(0, y);
        });
      };
      const bind = (mq, fn) => (mq.addEventListener ? mq.addEventListener('change', fn) : mq.addListener(fn));
      bind(mqLite, onLiteChange);
      bind(mqCards, onCardsChange);
    })();

    // Menu fixo (mobile): tocar no ícone da lista em que já estamos rola até o
    // topo. Fica no document, em captura, para rodar antes de qualquer outro
    // clique; a rolagem é animada aqui (comportamento "instant" a cada frame)
    // porque o CSS tem scroll-behavior: smooth, que brigaria com uma animação.
    (function initNavScrollTop() {
      let rafId = 0;
      const cancel = () => { if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } };
      ['wheel', 'touchstart', 'keydown'].forEach(type =>
        window.addEventListener(type, cancel, { passive: true, capture: true }));

      // Quem rola a página pode ser a janela, o <html> ou o <body> (com
      // html/body em height:100% + overflow-x:hidden, o body vira o contêiner
      // de rolagem e window.scrollTo não faz nada). Então junta todos os
      // candidatos que estão rolados e leva todos ao topo.
      function getScrollers() {
        const found = new Set();
        const root = document.scrollingElement || document.documentElement;
        [root, document.documentElement, document.body].forEach(el => { if (el) found.add(el); });
        // Qualquer outro elemento que esteja rolado de verdade (contêiner interno).
        const all = document.body.querySelectorAll('*');
        for (let i = 0; i < all.length; i++) {
          const el = all[i];
          if (el.scrollTop > 0 && !el.closest('#categoryDrawer, #posterLightbox, #mobileBottomNav')) found.add(el);
        }
        return Array.from(found);
      }

      function scrollToTop() {
        cancel();
        const scrollers = getScrollers();
        const startPositions = scrollers.map(el => el.scrollTop || 0);
        const winStart = window.scrollY || 0;
        const startY = Math.max(winStart, ...startPositions);
        if (startY <= 0) return;
        const setTop = (factor) => {
          if (winStart > 0) window.scrollTo({ top: Math.round(winStart * factor), behavior: 'instant' });
          scrollers.forEach((el, i) => {
            if (startPositions[i] > 0) el.scrollTo({ top: Math.round(startPositions[i] * factor), behavior: 'instant' });
          });
        };
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setTop(0); return; }
        const duration = Math.min(900, 380 + startY / 12);
        const t0 = performance.now();
        const step = (now) => {
          const p = Math.min(1, (now - t0) / duration);
          setTop(Math.pow(1 - p, 3));
          rafId = p < 1 ? requestAnimationFrame(step) : 0;
        };
        rafId = requestAnimationFrame(step);
      }

      window.addEventListener('click', (event) => {
        const btn = event.target && event.target.closest
          ? event.target.closest('#mobileBottomNav .mobile-nav-btn')
          : null;
        if (!btn || btn.hasAttribute('data-mobile-action')) return;
        const mode = btn.getAttribute('data-mobile-mode');
        const isCurrent = (mode && mode === currentCategory)
          || (btn.classList.contains('active') && !btn.classList.contains('mobile-nav-btn--menu'));
        if (!isCurrent) return;
        const drawerEl = document.getElementById('categoryDrawer');
        const drawerOpen = !!drawerEl && drawerEl.classList.contains('show')
          && drawerEl.getAttribute('aria-hidden') === 'false';
        const inCalendar = mode === 'watching' && window.__isReleaseCalendarMode && window.__isReleaseCalendarMode();
        if (drawerOpen || inCalendar) return;
        event.preventDefault();
        event.stopPropagation();
        scrollToTop();
      }, true);
    })();

    // ── Dock inferior "inteligente" (mobile) ──
    // Some sozinho ao rolar a página pra baixo e volta ao rolar pra cima, ao
    // chegar no topo/rodapé da página, ou quando o drawer/lightbox abre.
    // O visual vem do CSS (.is-auto-hidden); aqui só se decide quando.
    (function initSmartBottomNav() {
      const nav = document.getElementById('mobileBottomNav');
      if (!nav) return;
      const mq = window.matchMedia('(max-width: 760px)');
      const TOP_ZONE = 60;      // perto do topo: sempre visível
      const HIDE_AFTER = 120;   // só esconde depois de rolar isso
      const THRESHOLD = 10;     // ignora tremidas pequenas
      const JUMP = 600;         // salto grande (restaurar scroll, trocar de lista): mostra
      // Quem rola pode ser a janela, o <html> ou o <body> (depende do CSS/navegador):
      // lê o maior scrollTop entre eles em vez de confiar só em window.scrollY.
      function readScroll() {
        const root = document.scrollingElement || document.documentElement;
        let best = root;
        [document.documentElement, document.body].forEach(el => {
          if (el && (el.scrollTop || 0) > (best.scrollTop || 0)) best = el;
        });
        const y = Math.max(window.scrollY || 0, best.scrollTop || 0);
        const max = best.scrollHeight - (best.clientHeight || window.innerHeight);
        return { y, max };
      }

      let lastY = readScroll().y;
      let accum = 0;
      let hidden = false;
      let ticking = false;

      function overlayOpen() {
        const drawer = document.getElementById('categoryDrawer');
        const lb = document.getElementById('posterLightbox');
        return !!((drawer && drawer.classList.contains('show')) || (lb && lb.classList.contains('open')));
      }

      function setHidden(value) {
        if (hidden === value) return;
        hidden = value;
        nav.classList.toggle('is-auto-hidden', value);
        document.body.classList.toggle('nav-auto-hidden', value);
      }

      function update() {
        ticking = false;
        const s = readScroll();
        const y = Math.max(0, s.y);
        const maxY = s.max;
        const dy = y - lastY;
        lastY = y;
        if (!mq.matches || overlayOpen()) { accum = 0; setHidden(false); return; }
        if (y <= TOP_ZONE || y >= maxY - 8 || Math.abs(dy) > JUMP) { accum = 0; setHidden(false); return; }
        if (dy === 0) return;
        accum = (accum !== 0 && (accum > 0) === (dy > 0)) ? accum + dy : dy;
        if (accum > THRESHOLD && y > HIDE_AFTER) setHidden(true);
        else if (accum < -THRESHOLD) setHidden(false);
      }

      // Captura em document: pega o scroll da janela e também o de html/body;
      // ignora contêineres internos (drawer, lightbox, carrosséis).
      document.addEventListener('scroll', (event) => {
        const t = event.target;
        if (t !== document && t !== document.documentElement && t !== document.body) return;
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(update);
      }, { passive: true, capture: true });

      const reset = () => { accum = 0; lastY = readScroll().y; setHidden(false); };
      // A barra de endereço do navegador recolhe ao rolar e dispara "resize"
      // (só a altura muda): só reseta quando a LARGURA muda (girar a tela etc.).
      let lastW = window.innerWidth;
      window.addEventListener('resize', () => {
        if (window.innerWidth !== lastW) { lastW = window.innerWidth; reset(); }
      });
      window.addEventListener('orientationchange', reset);
      if (mq.addEventListener) mq.addEventListener('change', reset);

      // Drawer/lightbox abrindo: garante o dock visível ao voltar.
      const watch = new MutationObserver(() => { if (overlayOpen()) reset(); });
      ['categoryDrawer', 'posterLightbox'].forEach(id => {
        const el = document.getElementById(id);
        if (el) watch.observe(el, { attributes: true, attributeFilter: ['class'] });
      });

      window.__showMobileNav = reset;
    })();
    initReleaseCalendar();
    updatePageTexts();
    restoreCalendarState();
    restoreScrollPosition();
    restoreDrawerState();
    restoreLightboxState();

    // O conteúdo principal aparece primeiro. Carrosséis decorativos e a
    // sincronização do progresso começam depois, sem bloquear o primeiro
    // render nem disputar a conexão com os pôsteres visíveis.
    const startDeferredStartupWork = () => {
      loadWatchProgressOverrides().then(changed => {
        if (!changed) return;
        // Atualiza só as barras: mantém imagens, listeners e posição da lista.
        document.querySelectorAll('.anime-item[data-watching-now="1"]').forEach(card => {
          const anime = watchingData.find(a => a.id === card.id);
          const progress = card.querySelector('.watch-progress');
          if (!anime || !progress) return;
          const template = document.createElement('template');
          template.innerHTML = createAnimeCard(anime, 'watching');
          const replacement = template.content.querySelector('.watch-progress');
          if (replacement) progress.replaceWith(replacement);
        });
      });
    };
    if ('requestIdleCallback' in window) {
      requestIdleCallback(startDeferredStartupWork, { timeout: 900 });
    } else {
      setTimeout(startDeferredStartupWork, 180);
    }

    // ── Desliga o wallpaper borrado dos cards (.anime-item-ambient) durante
    // rolagem ativa (ver a regra "body.is-scrolling-ambient" no CSS) —
    // mesma ideia já usada no preview do "Watched This Month". Isso tira
    // o custo de recompor dezenas de camadas com filter: blur() a cada
    // frame, que é o que mais pesa em listas grandes tipo Myranks/"All"
    // (~270 itens) comparado com listas menores tipo Plan to Watch
    // (~120 itens). O blur volta a aparecer pouco depois que a rolagem
    // para de verdade (debounce), sem precisar de nenhum RAF contínuo.
    (function initAmbientScrollSuppression() {
      // Desktop (>= 761px): o wallpaper borrado dos cards continua visível
      // durante a rolagem. No mobile, segue sendo suspenso por desempenho.
      const desktopAmbientMq = window.matchMedia('(min-width: 761px)');
      const syncKeepAmbient = () => document.body.classList.toggle('keep-ambient-scroll', desktopAmbientMq.matches);
      syncKeepAmbient();
      if (desktopAmbientMq.addEventListener) desktopAmbientMq.addEventListener('change', syncKeepAmbient);
      else if (desktopAmbientMq.addListener) desktopAmbientMq.addListener(syncKeepAmbient);

      let ambientScrollTimeout = null;
      let ambientScrollFrame = 0;

      function finishAmbientScrolling() {
        window.__scrollingNow = false;
        if (ambientScrollFrame) {
          cancelAnimationFrame(ambientScrollFrame);
          ambientScrollFrame = 0;
        }
        if (ambientScrollTimeout) {
          clearTimeout(ambientScrollTimeout);
          ambientScrollTimeout = null;
        }
        document.body.classList.remove('is-scrolling-ambient');
        document.dispatchEvent(new CustomEvent('myhtml:scroll-idle'));
      }

      function markAmbientScrolling() {
        // Mobile leve: o fundo borrado já não existe, então não vale a pena
        // trocar uma classe no <body> (invalida o estilo de todos os cards) no
        // começo/fim de cada rolagem. Só marca uma flag em memória.
        if (__MOBILE_LITE) {
          window.__scrollingNow = true;
          if (ambientScrollTimeout) clearTimeout(ambientScrollTimeout);
          ambientScrollTimeout = setTimeout(finishAmbientScrolling, 120);
          return;
        }
        // No máximo uma alteração de classe por frame, mesmo em trackpads
        // que emitem muitos eventos de scroll no mesmo instante.
        if (!ambientScrollFrame) {
          ambientScrollFrame = requestAnimationFrame(() => {
            ambientScrollFrame = 0;
            document.body.classList.add('is-scrolling-ambient');
          });
        }
        if (ambientScrollTimeout) clearTimeout(ambientScrollTimeout);
        ambientScrollTimeout = setTimeout(finishAmbientScrolling, 120);
      }
      // capture: true — o scroll NÃO borbulha de elementos internos (ex: o
      // .search-drawer-results rola por conta própria), então sem captura
      // esta proteção só ligava na rolagem da página e nunca na do search.
      window.addEventListener('scroll', markAmbientScrolling, { passive: true, capture: true });
      if ('onscrollend' in window) {
        window.addEventListener('scrollend', finishAmbientScrolling, { passive: true, capture: true });
      }
    })();

    // ── Botão flutuante: topo <-> final da página ──
    (function initScrollFab() {
      const scrollFab = document.getElementById('scrollFab');
      if (!scrollFab) return;

      const SCROLLED_THRESHOLD = 300;
      let lastScrolled = null;
      let refreshFrame = 0;
      function updateDirection() {
        const scrolled = (window.scrollY || 0) > SCROLLED_THRESHOLD;
        if (scrolled === lastScrolled) return;
        lastScrolled = scrolled;
        scrollFab.classList.toggle('scrolled', scrolled);
        scrollFab.setAttribute('aria-label', scrolled ? 'Ir para o topo da página' : 'Ir para o final da página');
      }
      function update() {
        updateDirection();
        if (refreshFrame) return;
        refreshFrame = requestAnimationFrame(() => {
          refreshFrame = 0;
          scrollFab.classList.toggle('visible', document.documentElement.scrollHeight - window.innerHeight > 80);
        });
      }
      window.addEventListener('scroll', updateDirection, {passive:true});
      window.addEventListener('resize', update, {passive:true});
      window.__refreshScrollFab = update;
      if ('ResizeObserver' in window) new ResizeObserver(update).observe(container);

      scrollFab.addEventListener('click', () => {
        if (scrollFab.classList.contains('scrolled')) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
        }
      });

      update();
    })();

    // ── Mobile: barra de rolagem arrastável (fast scroll) das listas ──
    // A barra nativa fica escondida no mobile; aqui aparece uma alça fina
    // enquanto se rola a página. Segurar nela e arrastar rola a página
    // proporcionalmente (bem mais rápido que arrastar o conteúdo).
    (function initPageFastScroll() {
      const doc = document.documentElement;
      const thumb = document.createElement('div');
      thumb.className = 'page-scrollthumb';
      thumb.setAttribute('aria-hidden', 'true');
      document.body.appendChild(thumb);

      const mq = window.matchMedia('(max-width: 760px)');
      const TOP_INSET = 64;      // respiro no topo da trilha
      const MIN_THUMB = 52;      // altura mínima da alça
      const MIN_SCROLLABLE = 240; // só aparece se a página rola pelo menos isso

      const modalOpen = () => {
        const lb = document.getElementById('posterLightbox');
        return !!(lb && lb.classList.contains('open'));
      };

      let geo = { trackTop: 0, trackH: 0, thumbH: 0, max: 0 };
      let hideTimer = 0, dragging = false, raf = 0;
      let startY = 0, startThumbY = 0;

      function measure() {
        const vh = window.innerHeight;
        const total = Math.max(doc.scrollHeight, 1);
        const max = total - vh;
        const nav = document.getElementById('mobileBottomNav');
        const navTop = nav ? nav.getBoundingClientRect().top : vh;
        const bottomInset = Math.max(12, vh - navTop + 10);
        const trackTop = TOP_INSET;
        const trackH = Math.max(0, vh - TOP_INSET - bottomInset);
        const thumbH = Math.min(trackH, Math.max(MIN_THUMB, trackH * vh / total));
        geo = { trackTop, trackH, thumbH, max };
        return mq.matches && max > MIN_SCROLLABLE && trackH > MIN_THUMB && !modalOpen();
      }

      function thumbY() {
        const p = Math.min(1, Math.max(0, (window.scrollY || 0) / geo.max));
        return geo.trackTop + p * (geo.trackH - geo.thumbH);
      }

      // measure() lê scrollHeight/getBoundingClientRect (força layout). Durante o
      // scroll ele rodava a cada frame; agora a geometria fica em cache e só é
      // remedida a cada ~500ms (ou quando forçado: resize/arraste).
      let lastMeasureAt = 0, lastMeasureOk = false, lastThumbH = -1;
      function position(force) {
        const now = performance.now();
        if (force || now - lastMeasureAt > 500) {
          lastMeasureOk = measure();
          lastMeasureAt = now;
        }
        if (!lastMeasureOk || !mq.matches || modalOpen()) {
          thumb.classList.remove('active', 'dragging');
          return false;
        }
        if (geo.thumbH !== lastThumbH) {
          lastThumbH = geo.thumbH;
          thumb.style.height = geo.thumbH + 'px';
        }
        thumb.style.transform = 'translateY(' + thumbY() + 'px)';
        return true;
      }

      function scheduleHide() {
        clearTimeout(hideTimer);
        if (dragging) return;
        hideTimer = setTimeout(() => thumb.classList.remove('active'), 3000);
      }

      function reveal() {
        if (!position()) return;
        if (!thumb.classList.contains('active')) thumb.classList.add('active');
        scheduleHide();
      }

      window.addEventListener('scroll', function() {
        if (raf) return;
        raf = requestAnimationFrame(() => { raf = 0; reveal(); });
      }, { passive: true });

      // O toque na alça não pode virar swipe de troca de lista nem pull-to-refresh.
      thumb.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
      thumb.addEventListener('touchmove', e => { e.preventDefault(); e.stopPropagation(); }, { passive: false });
      thumb.addEventListener('touchend', e => e.stopPropagation(), { passive: true });

      thumb.addEventListener('pointerdown', function(e) {
        if (!position(true)) return;
        e.preventDefault();
        e.stopPropagation();
        dragging = true;
        startY = e.clientY;
        startThumbY = thumbY();
        doc.style.scrollBehavior = 'auto';
        clearTimeout(hideTimer);
        thumb.classList.add('active', 'dragging');
        try { thumb.setPointerCapture(e.pointerId); } catch (_) {}
      });
      thumb.addEventListener('pointermove', function(e) {
        if (!dragging) return;
        e.preventDefault();
        measure(); // a página pode crescer durante o arraste (carrega mais itens)
        const range = geo.trackH - geo.thumbH;
        if (range <= 0 || geo.max <= 0) return;
        const p = Math.min(1, Math.max(0, (startThumbY + (e.clientY - startY) - geo.trackTop) / range));
        window.scrollTo(0, p * geo.max);
      });
      function endDrag() {
        if (!dragging) return;
        dragging = false;
        doc.style.scrollBehavior = '';
        thumb.classList.remove('dragging');
        scheduleHide();
      }
      thumb.addEventListener('pointerup', endDrag);
      thumb.addEventListener('pointercancel', endDrag);
      thumb.addEventListener('lostpointercapture', endDrag);

      window.addEventListener('resize', function() { if (thumb.classList.contains('active')) position(true); }, { passive: true });
    })();

    // Usado pela camada do botão "voltar": depois de um history.go() interno,
    // a URL volta pra da categoria antiga; isso a realinha com a categoria atual.
    window.__syncCategoryUrl = () => updateURLForCategory(currentCategory);

    window.addEventListener('hashchange', () => {
      // Ignora hashchange causado pelo history.go() interno da camada "voltar"
      // (fechar drawer/lightbox), senão a lista volta pra categoria anterior.
      if (Date.now() < (window.__suppressHashChangeUntil || 0)) return;
      const mode = getModeFromHash();
      if (mode && mode !== currentCategory) {
        currentCategory = mode;
        render();
        restoreScrollPosition();
      }
    });

  });
// ── Botão "voltar" do celular ──
// Com o posterlightbox, o zoom da imagem ou o drawer abertos, o "voltar" fecha
// a camada (uma por vez) em vez de sair do site. Na lista de animes (nada
// aberto) o comportamento normal do navegador continua.
(function setupBackButtonLayers() {
  if (!window.history || !history.pushState) return;
  const layers = [
    { key: 'zoom', el: () => document.getElementById('posterLightboxZoom') || document.querySelector('.poster-lightbox-zoom'),
      isOpen: el => !!el && el.classList.contains('open'),
      close: el => el.click() },
    { key: 'lightbox', el: () => document.getElementById('posterLightbox'),
      isOpen: el => !!el && el.classList.contains('open'),
      close: () => document.getElementById('posterLightboxClose')?.click() },
    { key: 'drawer', el: () => document.getElementById('categoryDrawer'),
      // O openDrawer() só adiciona a classe "show" no próximo frame
      // (requestAnimationFrame), mas já define aria-hidden="false" na hora.
      // Ao abrir a busca a partir do posterlightbox, o lightbox fecha e o
      // drawer abre no mesmo instante; se aqui só olhássemos "show", por um
      // frame nenhuma camada parecia aberta, o histórico era desfeito
      // (history.go) e logo depois refeito (pushState), e essa corrida
      // deixava o "voltar" sem entrada própria, fechando o app. Usando
      // aria-hidden, a troca lightbox -> drawer é vista como uma
      // substituição, sem mexer no histórico.
      isOpen: el => !!el && (el.classList.contains('show') || el.getAttribute('aria-hidden') === 'false'),
      close: () => document.getElementById('drawerCloseBtn')?.click() }
  ];
  const stack = [];      // camadas abertas, da mais antiga para a mais recente
  let depth = 0;         // entradas de histórico criadas por nós
  let ignorePops = 0;    // popstates causados por nossos próprios history.go()

  function sync() {
    const open = layers.filter(l => l.isOpen(l.el()));
    const openKeys = open.map(l => l.key);
    for (let i = stack.length - 1; i >= 0; i--) {
      if (!openKeys.includes(stack[i])) stack.splice(i, 1);
    }
    openKeys.forEach(k => { if (!stack.includes(k)) stack.push(k); });
    while (depth < stack.length) {
      try { history.pushState({ __layer: stack[depth] }, '', location.href); } catch (e) {}
      depth++;
    }
    if (depth > stack.length) {
      const extra = depth - stack.length;
      depth = stack.length;
      ignorePops++;
      window.__suppressHashChangeUntil = Date.now() + 800;
      history.go(-extra);
    }
  }

  window.addEventListener('popstate', () => {
    if (ignorePops > 0) {
      ignorePops--;
      // A URL voltou pra da categoria antiga: realinha com a categoria atual.
      if (typeof window.__syncCategoryUrl === 'function') window.__syncCategoryUrl();
      if (typeof window.__resetPageTitleIfClosed === 'function') {
        window.__resetPageTitleIfClosed();
        setTimeout(window.__resetPageTitleIfClosed, 60);
      }
      return;
    }
    if (depth <= 0 || !stack.length) { depth = 0; return; }
    depth--;
    const key = stack[stack.length - 1];
    const layer = layers.find(l => l.key === key);
    const el = layer && layer.el();
    if (layer && layer.isOpen(el)) layer.close(el);
    // Se a camada não fechou (ex.: o clique foi ignorado), reequilibra.
    setTimeout(sync, 0);
  });

  const observer = new MutationObserver(sync);
  function attach() {
    layers.forEach(l => {
      const el = l.el();
      if (el) observer.observe(el, { attributes: true, attributeFilter: ['class', 'aria-hidden'] });
    });
    sync();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach);
  else attach();
})();


/* ══════════════════════════════════════════════════════════════
   UI SFX — sons de interface (drawer, digitar, apagar, clicar...)
   Sintetizados com Web Audio: não precisa de nenhum arquivo de áudio.
   Ajuste o volume em SFX_VOLUME; desligue com UISfx.setEnabled(false)
   (a escolha fica salva no navegador). Para remover tudo, apague este bloco.
   ══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  const SFX_VOLUME = 0.6;          // 0 a 1 (volume geral dos sons de interface)
  const STORE_KEY = 'uiSfxEnabled';

  let enabled = true;
  try { enabled = localStorage.getItem(STORE_KEY) !== '0'; } catch (e) {}

  let ctx = null, master = null, noiseBuf = null;
  function ensureCtx() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return ctx; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = SFX_VOLUME;
      master.connect(ctx.destination);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    } catch (e) { ctx = null; }
    return ctx;
  }
  // O navegador só libera áudio depois de um gesto do usuário.
  ['pointerdown', 'keydown', 'touchstart'].forEach(ev =>
    window.addEventListener(ev, ensureCtx, { capture: true, passive: true }));

  // Tom curto com envelope rápido (f0 -> f1 em dur segundos).
  function tone(type, f0, f1, dur, gain, delay) {
    const c = ensureCtx(); if (!c || !enabled) return;
    const t = c.currentTime + (delay || 0);
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }
  // Varredura de ruído filtrado (whoosh).
  function sweep(f0, f1, dur, gain, q) {
    const c = ensureCtx(); if (!c || !enabled) return;
    const t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = noiseBuf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = q || 1.2;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(master);
    s.start(t); s.stop(t + dur + 0.02);
  }
  const jitter = (v, p) => v * (1 + (Math.random() * 2 - 1) * (p || 0.06));

  const SFX = {
    click()      { tone('triangle', jitter(1500), 900, 0.05, 0.09); },
    tab()        { tone('triangle', jitter(1900), 1200, 0.045, 0.08); tone('sine', 2600, 2600, 0.03, 0.03, 0.02); },
    inc()        { tone('triangle', 1300, 1900, 0.06, 0.09); },
    dec()        { tone('triangle', 1300, 850, 0.06, 0.09); },
    type()       { tone('square', jitter(2300, 0.1), 1700, 0.02, 0.028); },
    del()        { tone('square', jitter(1200, 0.08), 800, 0.028, 0.034); },
    enter()      { tone('triangle', 900, 900, 0.07, 0.08); tone('triangle', 1350, 1350, 0.09, 0.08, 0.06); },
    drawerOpen() { sweep(350, 2400, 0.24, 0.22, 0.9); tone('sine', 260, 520, 0.2, 0.05); },
    drawerClose(){ sweep(2200, 300, 0.2, 0.18, 0.9); tone('sine', 480, 240, 0.18, 0.045); },
    lbOpen()     { tone('sine', 420, 880, 0.12, 0.09); sweep(500, 1800, 0.14, 0.08, 1.5); },
    lbClose()    { tone('sine', 760, 360, 0.1, 0.08); },
  };

  let lastType = 0;
  function throttled(name, gap) {
    const now = performance.now();
    if (now - lastType < gap) return;
    lastType = now;
    SFX[name]();
  }

  // ── Digitar / apagar / Enter em qualquer campo de texto ──
  const TEXT_INPUT = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]):not([type=submit]), textarea';
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (!t || !t.matches || !t.matches(TEXT_INPUT)) return;
    const it = e.inputType || '';
    if (it.startsWith('delete')) throttled('del', 30);
    else throttled('type', 30);
  }, true);
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key === 'Enter' && !e.repeat && t && t.matches && t.matches(TEXT_INPUT)) SFX.enter();
  }, true);

  // ── Cliques ──
  const CLICKABLE = 'button, a[href], [role="button"], .drawer-tab, label, summary, select';
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target.closest(CLICKABLE) : null;
    if (!t || t.disabled || t.getAttribute('aria-disabled') === 'true') return;
    // O pôster tem o seu próprio som (abrir o lightbox).
    if (t.closest('.poster-wrap')) return;
    if (t.classList.contains('watch-progress-inc')) return SFX.inc();
    if (t.classList.contains('watch-progress-dec')) return SFX.dec();
    if (t.classList.contains('drawer-tab')) return SFX.tab();
    SFX.click();
  }, true);

  // ── Drawer e lightbox: observa a classe que o seu código já alterna ──
  function watch(id, cls, onOpen, onClose) {
    const el = document.getElementById(id);
    if (!el) return;
    let was = el.classList.contains(cls);
    new MutationObserver(() => {
      const now = el.classList.contains(cls);
      if (now === was) return;
      was = now;
      (now ? onOpen : onClose)();
    }).observe(el, { attributes: true, attributeFilter: ['class'] });
  }
  function init() {
    watch('categoryDrawer', 'show', SFX.drawerOpen, SFX.drawerClose);
    watch('posterLightbox', 'open', SFX.lbOpen, SFX.lbClose);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.UISfx = Object.assign({}, SFX, {
    setEnabled(v) {
      enabled = !!v;
      try { localStorage.setItem(STORE_KEY, enabled ? '1' : '0'); } catch (e) {}
    },
    isEnabled() { return enabled; },
  });
})();

// ── Aviso de nova versão disponível ──
// O service worker agora serve o app shell (HTML/JS/CSS) direto do cache
// pra abrir instantâneo, e revalida em segundo plano. Quando ele detecta
// que o conteúdo baixado é diferente do cache, manda essa mensagem; aqui
// só mostramos um aviso simples pra recarregar quando o usuário quiser
// (nunca recarrega sozinho, pra não interromper o que a pessoa tá fazendo).
(function setupUpdateToast() {
  if (!('serviceWorker' in navigator)) return;
  let shown = false;
  function showToast() {
    if (shown) return;
    shown = true;
    const el = document.createElement('div');
    el.setAttribute('role', 'status');
    Object.assign(el.style, {
      position: 'fixed', left: '50%', bottom: 'calc(16px + env(safe-area-inset-bottom, 0px))',
      transform: 'translateX(-50%)', zIndex: '99999',
      display: 'flex', alignItems: 'center', gap: '10px',
      padding: '10px 14px', borderRadius: '999px',
      background: 'rgba(20,20,22,0.92)', color: '#f5f5f5',
      font: '13px/1.3 system-ui, -apple-system, sans-serif',
      boxShadow: '0 6px 24px rgba(0,0,0,0.4)',
      border: '1px solid rgba(255,255,255,0.1)',
      backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)',
      maxWidth: 'calc(100vw - 32px)',
    });
    const label = document.createElement('span');
    label.textContent = 'Nova versão disponível';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Recarregar';
    Object.assign(btn.style, {
      background: '#fff', color: '#111', border: 'none', borderRadius: '999px',
      padding: '6px 12px', font: 'inherit', fontWeight: '600', cursor: 'pointer', flexShrink: '0',
    });
    btn.addEventListener('click', () => location.reload());
    el.appendChild(label);
    el.appendChild(btn);
    document.body.appendChild(el);
  }
  navigator.serviceWorker.addEventListener('message', event => {
    if (event?.data?.type === 'myhtml-update-available') showToast();
  });
})();