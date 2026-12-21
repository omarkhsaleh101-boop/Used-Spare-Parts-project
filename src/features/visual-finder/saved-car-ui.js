/**
 * "عربيتي" saved-car bar: add / edit / remove UI for logged-in users only,
 * shown on the buyer account/profile page and the listing page (never home).
 * All persistence and validation go through the pure
 * helpers in saved-car.js; this module only renders and wires events.
 *
 * Variants:
 * - 'profile': shows the car plus a link to the fitting parts; when no car
 *              is saved yet the editor is prefilled from `initialDraft`
 *              (the buyer's last search) for review — never auto-saved.
 * - 'listing': shows the car plus the "يناسب عربيتي" filter toggle, the
 *              matched/total count and a one-tap clear. The page owns the
 *              filter state and pushes it in via controller.setFilterState().
 *
 * Text is rendered in the active language directly (Egyptian Arabic / EN)
 * and the root is marked data-preserve-language so the dictionary
 * translator does not rewrite the dynamic car label.
 */
import {
  SAVED_CAR_CHANGED_EVENT,
  SAVED_CAR_FILTER_PARAM,
  SAVED_CAR_STORAGE_KEY,
  clearSavedCar,
  loadSavedCar,
  saveSavedCar,
  savedCarLabel
} from './saved-car.js';
import {
  getModelsForMake,
  getOtherMakes,
  getPopularMakes,
  getVehicleYears
} from '../listings/vehicle-catalog.js';

const COPY = {
  ar: {
    myCar: 'عربيتي',
    noCarTitle: 'احفظ عربيتك مرة واحدة',
    noCarHint: 'هنملّي بياناتها في البحث وطلبات القطع، ونفلترلك اللي يناسبها على طول.',
    addCar: 'احفظ عربيتك',
    edit: 'تعديل',
    remove: 'شيل عربيتي',
    save: 'احفظ العربية',
    cancel: 'إلغاء',
    make: 'الماركة',
    model: 'الموديل',
    year: 'سنة الصنع',
    chooseMake: 'اختار الماركة',
    chooseModel: 'اختار الموديل',
    chooseMakeFirst: 'اختار الماركة الأول',
    yearOptional: 'مش متأكد من السنة',
    popularMakes: 'الأكثر انتشاراً',
    allMakes: 'كل الماركات',
    needMakeModel: 'اختار الماركة والموديل الأول عشان نحفظ عربيتك.',
    seeFitting: 'شوف القطع اللي تناسبها',
    fitsMyCar: 'يناسب عربيتي',
    clearFilter: 'إلغاء الفلتر',
    filterOnNoCar: 'الفلتر شغال بس لسه ما حفظتش عربية، فبنعرض كل القطع. احفظ عربيتك عشان نفلترلك.',
    showingCount: (matched, total) => `بيتعرض ${matched} من ${total} قطعة تناسب عربيتك`,
    savedNote: 'محفوظة على جهازك، تقدر تعدّلها أو تشيلها في أي وقت.',
    draftFromSearch: label => `لقينا آخر بحث ليك: ${label}. راجعه وعدّله لو محتاج، وبعدين احفظه كعربيتك.`
  },
  en: {
    myCar: 'My car',
    noCarTitle: 'Save your car once',
    noCarHint: 'We will prefill it in search and part requests, and filter parts that fit it.',
    addCar: 'Save your car',
    edit: 'Edit',
    remove: 'Remove my car',
    save: 'Save car',
    cancel: 'Cancel',
    make: 'Make',
    model: 'Model',
    year: 'Year',
    chooseMake: 'Choose make',
    chooseModel: 'Choose model',
    chooseMakeFirst: 'Choose the make first',
    yearOptional: 'Not sure of the year',
    popularMakes: 'Most common',
    allMakes: 'All makes',
    needMakeModel: 'Choose the make and model first so we can save your car.',
    seeFitting: 'See parts that fit it',
    fitsMyCar: 'Fits my car',
    clearFilter: 'Clear filter',
    filterOnNoCar: 'The filter is on but no car is saved yet, so all parts are shown. Save your car to filter.',
    showingCount: (matched, total) => `Showing ${matched} of ${total} parts that fit your car`,
    savedNote: 'Saved on this device; edit or remove it anytime.',
    draftFromSearch: label => `We found your last search: ${label}. Review or edit it, then save it as your car.`
  }
};

let barSequence = 0;

function isEnglish() {
  return String(document.documentElement?.lang || 'ar').toLowerCase().startsWith('en');
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name, className = 'text-[18px]') {
  const node = el('span', `material-symbols-outlined ${className} shrink-0`, name);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

const BTN_BASE = 'inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]';
const BTN_DARK = `${BTN_BASE} bg-[#0F172A] text-white hover:bg-black`;
const BTN_GHOST = `${BTN_BASE} border border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low`;
const SELECT_CLASS = 'w-full min-h-[48px] px-3 py-2 text-base md:text-sm rounded-lg border border-outline-variant bg-surface-container-lowest text-on-surface focus:border-secondary focus:ring-1 focus:ring-secondary focus:outline-none';

export function mountSavedCarBar(root, { variant = 'profile', onChange = null, onToggleFilter = null, initialDraft = null } = {}) {
  if (!root) return null;
  barSequence += 1;
  const barId = `saved-car-bar-${barSequence}`;
  root.setAttribute('data-preserve-language', '');

  let car = loadSavedCar();
  let editing = false;
  let filterState = { active: false, matched: null, total: null };

  function copy() {
    return isEnglish() ? COPY.en : COPY.ar;
  }

  function notify(action, previousCar = null) {
    window.dispatchEvent(new CustomEvent(SAVED_CAR_CHANGED_EVENT, {
      detail: { car, previousCar, action, source: barId }
    }));
    if (typeof onChange === 'function') onChange(car, action, previousCar);
  }

  function renderEditor() {
    const t = copy();
    const lang = isEnglish() ? 'en' : 'ar';
    const wrap = el('div', 'space-y-3');
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', t.myCar);

    const heading = el('p', 'flex items-center gap-1.5 text-sm font-extrabold text-on-surface');
    heading.append(icon('directions_car', 'text-[20px] text-secondary'), el('span', '', t.myCar));
    wrap.appendChild(heading);
    if (!car && initialDraft) {
      const note = el('p', 'text-[11px] font-medium text-on-surface-variant leading-relaxed',
        t.draftFromSearch(savedCarLabel(initialDraft, lang)));
      note.setAttribute('role', 'status');
      wrap.appendChild(note);
    }

    const grid = el('div', 'grid grid-cols-1 sm:grid-cols-3 gap-2.5');

    const makeSelect = el('select', SELECT_CLASS);
    makeSelect.setAttribute('aria-label', t.make);
    makeSelect.appendChild(new Option(t.chooseMake, ''));
    const popularGroup = document.createElement('optgroup');
    popularGroup.label = t.popularMakes;
    for (const make of getPopularMakes()) {
      popularGroup.appendChild(new Option(lang === 'en' ? make.en : make.ar, make.slug));
    }
    const otherGroup = document.createElement('optgroup');
    otherGroup.label = t.allMakes;
    for (const make of getOtherMakes(lang)) {
      otherGroup.appendChild(new Option(lang === 'en' ? make.en : make.ar, make.slug));
    }
    makeSelect.append(popularGroup, otherGroup);
    const initial = car || initialDraft;
    if (initial?.make) makeSelect.value = initial.make;

    const modelSelect = el('select', SELECT_CLASS);
    modelSelect.setAttribute('aria-label', t.model);
    const fillModels = (selectedModel = '') => {
      modelSelect.replaceChildren();
      if (!makeSelect.value) {
        modelSelect.appendChild(new Option(t.chooseMakeFirst, ''));
        modelSelect.disabled = true;
        return;
      }
      modelSelect.disabled = false;
      modelSelect.appendChild(new Option(t.chooseModel, ''));
      const models = [...getModelsForMake(makeSelect.value)]
        .sort((a, b) => (lang === 'en' ? a.en : a.ar).localeCompare(lang === 'en' ? b.en : b.ar, lang));
      for (const model of models) {
        modelSelect.appendChild(new Option(lang === 'en' ? model.en : model.ar, model.slug));
      }
      if (selectedModel) modelSelect.value = selectedModel;
    };
    fillModels(initial?.model || '');
    makeSelect.addEventListener('change', () => fillModels(''));

    const yearSelect = el('select', SELECT_CLASS);
    yearSelect.setAttribute('aria-label', t.year);
    yearSelect.appendChild(new Option(t.yearOptional, ''));
    for (const year of getVehicleYears()) {
      yearSelect.appendChild(new Option(year, year));
    }
    if (initial?.year) yearSelect.value = initial.year;

    const field = (labelText, control) => {
      const label = el('label', 'block text-xs font-bold text-on-surface-variant space-y-1');
      label.append(el('span', '', labelText), control);
      return label;
    };
    grid.append(field(t.make, makeSelect), field(t.model, modelSelect), field(t.year, yearSelect));
    wrap.appendChild(grid);

    const error = el('p', 'hidden text-xs font-bold text-error');
    error.setAttribute('role', 'alert');
    wrap.appendChild(error);

    const actions = el('div', 'flex flex-wrap items-center gap-2');
    const saveBtn = el('button', BTN_DARK);
    saveBtn.type = 'button';
    saveBtn.append(icon('bookmark', 'text-[16px]'), el('span', '', t.save));
    saveBtn.addEventListener('click', () => {
      const saved = makeSelect.value && modelSelect.value
        ? saveSavedCar({
          make: makeSelect.value,
          model: modelSelect.value,
          year: yearSelect.value
        })
        : null;
      if (!saved || !saved.model) {
        error.textContent = t.needMakeModel;
        error.classList.remove('hidden');
        (makeSelect.value ? modelSelect : makeSelect).focus();
        return;
      }
      const previousCar = car;
      car = saved;
      editing = false;
      render();
      notify('save', previousCar);
    });
    const cancelBtn = el('button', BTN_GHOST, t.cancel);
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => {
      editing = false;
      render();
    });
    actions.append(saveBtn, cancelBtn);
    wrap.appendChild(actions);
    return wrap;
  }

  function renderSummary() {
    const t = copy();
    const lang = isEnglish() ? 'en' : 'ar';
    const wrap = el('div', 'flex flex-wrap items-center gap-x-3 gap-y-2');

    const main = el('div', 'flex items-center gap-2 min-w-0 grow');
    main.appendChild(icon('directions_car', 'text-[22px] text-secondary'));
    const textWrap = el('div', 'min-w-0');
    if (car) {
      const title = el('p', 'text-sm font-extrabold text-on-surface truncate');
      title.append(el('span', '', `${t.myCar}: `));
      const label = el('bdi', '', savedCarLabel(car, lang));
      title.appendChild(label);
      textWrap.appendChild(title);
      if (variant === 'listing' && filterState.active
        && Number.isFinite(filterState.matched) && Number.isFinite(filterState.total)) {
        const count = el('p', 'text-[11px] font-bold text-emerald-800 tabular-nums',
          t.showingCount(filterState.matched, filterState.total));
        count.setAttribute('role', 'status');
        count.setAttribute('aria-live', 'polite');
        textWrap.appendChild(count);
      } else {
        textWrap.appendChild(el('p', 'text-[11px] font-medium text-on-surface-variant', t.savedNote));
      }
    } else {
      textWrap.appendChild(el('p', 'text-sm font-extrabold text-on-surface', t.noCarTitle));
      textWrap.appendChild(el('p', 'text-[11px] font-medium text-on-surface-variant leading-relaxed',
        variant === 'listing' && filterState.active
          ? t.filterOnNoCar
          : (initialDraft ? t.draftFromSearch(savedCarLabel(initialDraft, lang)) : t.noCarHint)));
    }
    main.appendChild(textWrap);
    wrap.appendChild(main);

    const actions = el('div', 'flex flex-wrap items-center gap-1.5 shrink-0');
    if (!car) {
      const addBtn = el('button', BTN_DARK);
      addBtn.type = 'button';
      addBtn.append(icon('add', 'text-[16px]'), el('span', '', t.addCar));
      addBtn.addEventListener('click', () => {
        editing = true;
        render();
        root.querySelector('select')?.focus();
      });
      actions.appendChild(addBtn);
      if (variant === 'listing' && filterState.active) {
        const clearBtn = el('button', BTN_GHOST, t.clearFilter);
        clearBtn.type = 'button';
        clearBtn.addEventListener('click', () => onToggleFilter?.(false));
        actions.appendChild(clearBtn);
      }
    } else {
      if (variant === 'listing') {
        const toggleBtn = el('button', filterState.active
          ? `${BTN_BASE} border border-emerald-700 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-500/25 shadow-sm`
          : BTN_GHOST);
        toggleBtn.type = 'button';
        toggleBtn.setAttribute('aria-pressed', String(Boolean(filterState.active)));
        toggleBtn.append(
          icon(filterState.active ? 'check_circle' : 'filter_alt', 'text-[16px]'),
          el('span', '', t.fitsMyCar)
        );
        toggleBtn.addEventListener('click', () => onToggleFilter?.(!filterState.active));
        actions.appendChild(toggleBtn);
        if (filterState.active) {
          const clearBtn = el('button', BTN_GHOST);
          clearBtn.type = 'button';
          clearBtn.append(icon('close', 'text-[15px]'), el('span', '', t.clearFilter));
          clearBtn.addEventListener('click', () => onToggleFilter?.(false));
          actions.appendChild(clearBtn);
        }
      } else {
        const link = el('a', BTN_DARK);
        link.href = `/listing_page?${SAVED_CAR_FILTER_PARAM}=1`;
        link.append(el('span', '', t.seeFitting), icon('arrow_forward', 'text-[16px] rtl-mirror'));
        actions.appendChild(link);
      }
      const editBtn = el('button', BTN_GHOST, t.edit);
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => {
        editing = true;
        render();
        root.querySelector('select')?.focus();
      });
      const removeBtn = el('button',
        `${BTN_BASE} text-error hover:bg-red-50`, t.remove);
      removeBtn.type = 'button';
      removeBtn.addEventListener('click', () => {
        const previousCar = car;
        clearSavedCar();
        car = null;
        editing = false;
        render();
        notify('remove', previousCar);
      });
      actions.append(editBtn, removeBtn);
    }
    wrap.appendChild(actions);
    return wrap;
  }

  function render() {
    root.replaceChildren(editing ? renderEditor() : renderSummary());
  }

  window.addEventListener('seller-language-changed', render);
  window.addEventListener(SAVED_CAR_CHANGED_EVENT, event => {
    if (event.detail?.source === barId) return;
    car = loadSavedCar();
    editing = false;
    render();
  });
  window.addEventListener('storage', event => {
    if (event.key !== SAVED_CAR_STORAGE_KEY) return;
    const previousCar = car;
    car = loadSavedCar();
    editing = false;
    render();
    if (typeof onChange === 'function') onChange(car, 'storage', previousCar);
  });

  render();

  return {
    getCar: () => car,
    refresh() {
      car = loadSavedCar();
      render();
    },
    openEditor() {
      editing = true;
      render();
      root.querySelector('select')?.focus();
    },
    setFilterState(next = {}) {
      filterState = {
        active: Boolean(next.active),
        matched: Number.isFinite(next.matched) ? next.matched : null,
        total: Number.isFinite(next.total) ? next.total : null
      };
      if (!editing) render();
    }
  };
}
