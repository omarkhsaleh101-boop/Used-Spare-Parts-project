import { escapeHtml } from '/src/shared/lib/html-utils.js';
import {
  buildSellerFirstSteps,
  parseSellerFirstStepsState,
  resolveSellerFirstStepsExpanded,
  sellerFirstStepsStorageKey,
  serializeSellerFirstStepsState
} from '/src/features/seller/seller-first-steps.js';

export function createFirstStepsController({ state: store }) {

  function readSellerFirstStepsState() {
    try {
      return parseSellerFirstStepsState(
        window.localStorage.getItem(sellerFirstStepsStorageKey(store.currentSellerId))
      );
    } catch {
      return { dismissed: false, shareDone: false, collapsed: null, completedSeen: false };
    }
  }

  function writeSellerFirstStepsState(patch) {
    try {
      const next = { ...readSellerFirstStepsState(), ...patch };
      window.localStorage.setItem(
        sellerFirstStepsStorageKey(store.currentSellerId),
        serializeSellerFirstStepsState(next)
      );
    } catch {
      // Storage unavailable (private mode): card simply reappears next visit.
    }
  }

  let sellerFirstStepsWasIncomplete = false;
  let sellerFirstStepsCompletedThisView = false;

  function renderSellerFirstSteps() {
    const section = document.getElementById('seller-first-steps');
    const list = document.getElementById('seller-first-steps-list');
    if (!section || !list) return;
    const en = document.documentElement.lang === 'en';
    const persisted = readSellerFirstStepsState();
    const buildState = () => buildSellerFirstSteps({
      profile: store.currentSellerProfile,
      listings: store.allListings,
      sellerId: store.currentSellerId,
      origin: window.location.origin,
      shareDone: persisted.shareDone,
      dismissed: persisted.dismissed,
      collapsed: persisted.collapsed,
      completedSeen: persisted.completedSeen,
      completedThisView: sellerFirstStepsCompletedThisView
    });
    let state = buildState();
    if (!state.allDone) sellerFirstStepsWasIncomplete = true;
    if (state.allDone && !persisted.completedSeen) {
      // Persist immediately so a refresh / screen change hides the card;
      // it only stays for this view if the last step finished here.
      writeSellerFirstStepsState({ completedSeen: true });
      if (sellerFirstStepsWasIncomplete && !sellerFirstStepsCompletedThisView) {
        sellerFirstStepsCompletedThisView = true;
        state = buildState();
      }
    }
    // First view starts expanded; remember that so later visits keep the
    // seller's own collapsed/expanded choice.
    if (persisted.collapsed === null && state.show) {
      writeSellerFirstStepsState({ collapsed: false });
    }
    section.classList.toggle('hidden', !state.show);
    if (!state.show) return;
    const completeBanner = document.getElementById('seller-first-steps-complete');
    if (completeBanner) completeBanner.classList.toggle('hidden', !state.allDone);
    list.classList.toggle('hidden', state.allDone);
    const expanded = resolveSellerFirstStepsExpanded(persisted);
    const body = document.getElementById('seller-first-steps-body');
    if (body) body.classList.toggle('hidden', !expanded && !state.allDone);
    const toggleBtn = document.getElementById('seller-first-steps-toggle');
    if (toggleBtn) {
      toggleBtn.classList.toggle('hidden', state.allDone);
      toggleBtn.setAttribute('aria-expanded', String(expanded));
      toggleBtn.textContent = en
        ? (expanded ? 'Hide steps' : 'Show steps')
        : (expanded ? 'إخفاء الخطوات' : 'عرض الخطوات');
      toggleBtn.onclick = () => {
        writeSellerFirstStepsState({ collapsed: expanded });
        renderSellerFirstSteps();
      };
    }
    const nextLink = document.getElementById('seller-first-steps-next');
    if (nextLink) {
      const next = state.nextStep;
      nextLink.classList.toggle('hidden', !next);
      nextLink.classList.toggle('flex', Boolean(next));
      if (next) {
        nextLink.href = next.href;
        if (next.external) { nextLink.target = '_blank'; nextLink.rel = 'noopener noreferrer'; }
        else { nextLink.removeAttribute('target'); nextLink.removeAttribute('rel'); }
        nextLink.textContent = en
          ? `Next step: ${next.labelEn}`
          : `الخطوة الجاية: ${next.labelAr}`;
        nextLink.onclick = next.id === 'share'
          ? () => { writeSellerFirstStepsState({ shareDone: true }); setTimeout(renderSellerFirstSteps, 0); }
          : null;
      }
    }
    const dismissBtn = document.getElementById('seller-first-steps-dismiss');
    if (dismissBtn) {
      // Completed card disappears on its own next refresh — no close button.
      dismissBtn.classList.toggle('hidden', state.allDone);
      dismissBtn.setAttribute('aria-label', en ? 'Close getting-started steps' : 'إغلاق خطوات البداية');
      dismissBtn.onclick = () => {
        const dialog = document.getElementById('seller-first-steps-dismiss-confirmation');
        const remaining = Math.max(0, state.totalCount - state.doneCount);
        if (!dialog || typeof dialog.showModal !== 'function') return;
        const title = document.getElementById('seller-first-steps-dismiss-title');
        const message = document.getElementById('seller-first-steps-dismiss-message');
        const cancelBtn = document.getElementById('seller-first-steps-dismiss-cancel');
        const confirmBtn = document.getElementById('seller-first-steps-dismiss-confirm');
        if (title) title.textContent = en ? 'Hide the getting-started steps?' : 'تخفي خطوات البداية؟';
        if (message) {
          const remainingAr = remaining === 1
            ? 'لسه عندك خطوة واحدة ما خلصتهاش.'
            : remaining === 2
              ? 'لسه عندك خطوتين ما خلصتهمش.'
              : `لسه عندك ${remaining} خطوات ما خلصتهاش.`;
          message.textContent = en
            ? `You still have ${remaining} unfinished ${remaining === 1 ? 'step' : 'steps'}. If you hide this card it won't show again, but you can finish the steps from your dashboard any time.`
            : `${remainingAr} لو خفيت الكارت مش هيظهر تاني، بس تقدر تكمل الخطوات من لوحة التحكم في أي وقت.`;
        }
        if (cancelBtn) cancelBtn.textContent = en ? 'No, keep it' : 'لأ، خلّيها';
        if (confirmBtn) confirmBtn.textContent = en ? 'Yes, hide it' : 'أيوه، اخفيها';
        let confirmed = false;
        if (cancelBtn) cancelBtn.onclick = () => dialog.close();
        if (confirmBtn) confirmBtn.onclick = () => {
          confirmed = true;
          writeSellerFirstStepsState({ dismissed: true });
          dialog.close();
          renderSellerFirstSteps();
        };
        // Backdrop click cancels; Escape is native <dialog> behaviour.
        // Neither persists anything — only the confirm button dismisses.
        dialog.onclick = (event) => {
          if (event.target === dialog) dialog.close();
        };
        dialog.onclose = () => {
          if (!confirmed) dismissBtn.focus();
        };
        if (!dialog.open) dialog.showModal();
        if (cancelBtn) cancelBtn.focus();
      };
    }
    const bar = document.getElementById('seller-first-steps-progress');
    const barWrap = document.getElementById('seller-first-steps-progressbar');
    const label = document.getElementById('seller-first-steps-progress-label');
    if (bar) bar.style.width = `${state.progressPercent}%`;
    if (barWrap) barWrap.setAttribute('aria-valuenow', String(state.progressPercent));
    if (label) label.textContent = `${state.progressPercent}%`;
    list.innerHTML = state.steps.map((step) => `
      <li>
        <a href="${escapeHtml(step.href)}" data-first-step="${escapeHtml(step.id)}"${step.external ? ' target="_blank" rel="noopener noreferrer"' : ''} class="flex items-start gap-2 rounded-lg border ${step.done ? 'border-neutral-300 bg-neutral-100' : 'border-outline-variant bg-surface-container-low hover:border-primary/40'} px-3 py-2 transition-colors">
          <span class="material-symbols-outlined text-[18px] ${step.done ? 'text-black' : 'text-outline'} shrink-0 mt-0.5" aria-hidden="true">${step.done ? 'check_circle' : 'radio_button_unchecked'}</span>
          <span class="min-w-0">
            <span class="block text-sm font-bold ${step.done ? 'text-neutral-600 line-through decoration-neutral-400' : 'text-on-surface'}">${escapeHtml(en ? step.labelEn : step.labelAr)}</span>
            <span class="hidden sm:block text-xs text-on-surface-variant mt-0.5">${escapeHtml(en ? step.hintEn : step.hintAr)}</span>
          </span>
        </a>
      </li>`).join('');
    const shareLink = list.querySelector('[data-first-step="share"]');
    if (shareLink) {
      shareLink.addEventListener('click', () => {
        writeSellerFirstStepsState({ shareDone: true });
        // WhatsApp opens in a new tab; refresh the checklist behind it.
        setTimeout(renderSellerFirstSteps, 0);
      });
    }
  }


  return {
    readSellerFirstStepsState,
    writeSellerFirstStepsState,
    renderSellerFirstSteps
  };

}
