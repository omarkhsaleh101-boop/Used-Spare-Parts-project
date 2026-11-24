import { fetchAvailableVehicleOptions, getCachedVehicleOptions } from '/supabase-client.js';
import { normalizeSearchValue, LEGACY_CATEGORY_MAP, LEGACY_PART_MAP } from '/parts-search.js';
import { getCategories, getSubcategories } from '/product-categories.js';
import { parseYearField } from '/csv-import.js';
import { openSelectDropdown } from '/html-utils.js?v=3';

const forms = document.querySelectorAll('[data-parts-search]');
const params = new URLSearchParams(location.search);
const cachedVehicleOptions = forms.length > 0 ? getCachedVehicleOptions() : null;
const sharedListingsPromise = forms.length > 0 ? fetchAvailableVehicleOptions() : null;

function setOptions(select, entries, selected) {
  const first = select.options[0];
  select.replaceChildren(first);
  for (const { value, label } of entries) {
    const option = new Option(label, value);
    option.setAttribute('data-preserve-language', '');
    select.add(option);
  }
  const normSelected = normalizeSearchValue(selected);
  const match = [...select.options].find(option => normalizeSearchValue(option.value) === normSelected);
  if (selected && !match) {
    const option = new Option(selected, selected);
    option.setAttribute('data-preserve-language', '');
    select.add(option);
  }
  select.value = match?.value || selected || '';
}

for (const form of forms) {
  const make = form.elements.make;
  const model = form.elements.model;
  const year = form.elements.year;
  const category = form.elements.category;
  const part = form.elements.part;
  let inventory = Array.isArray(cachedVehicleOptions) ? cachedVehicleOptions : [];
  let inventoryLoaded = Array.isArray(cachedVehicleOptions) && cachedVehicleOptions.length > 0;
  const initial = Object.fromEntries(['make', 'model', 'year', 'category', 'part'].map(key => [key, params.get(key) || '']));

  const initialCategory = (LEGACY_CATEGORY_MAP && LEGACY_CATEGORY_MAP[initial.category]) || initial.category;
  const initialPart = (LEGACY_PART_MAP && LEGACY_PART_MAP[initial.part]) || initial.part;

  const categories = getCategories();
  setOptions(category, categories.map(cat => ({ value: cat, label: cat })), initialCategory);

  function updateParts(selected = '') {
    const subs = getSubcategories(category.value);
    setOptions(part, subs.map(sub => ({ value: sub, label: sub })), selected);
    part.disabled = !subs.length && !selected;
  }

  function valuesFor(field, listings) {
    const values = new Map();
    for (const item of listings) {
      const value = String(item[field] ?? '').trim();
      if (!value) continue;
      if (field === 'year') {
        const parsed = parseYearField(value);
        if (parsed.isValid && parsed.years.length > 0) {
          for (const yr of parsed.years) {
            const normYr = normalizeSearchValue(yr);
            if (!values.has(normYr)) values.set(normYr, yr);
          }
          continue;
        }
      }
      const normValue = normalizeSearchValue(value);
      if (!values.has(normValue)) values.set(normValue, value);
    }
    return [...values.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map(value => ({ value, label: value }));
  }

  function setVehicleLoadingState(isLoading) {
    make.setAttribute('aria-busy', isLoading ? 'true' : 'false');
    make.classList.toggle('animate-pulse', isLoading);
    make.classList.toggle('bg-surface-container-low', isLoading);
    if (!isLoading) {
      make.removeAttribute('data-loading-select');
    }
  }

  function updateVehicles(selectedMake, selectedModel, selectedYear) {
    setOptions(make, valuesFor('make', inventory), selectedMake);
    const normMake = make.value ? normalizeSearchValue(make.value) : '';
    const matchingMake = normMake
      ? inventory.filter(item => normalizeSearchValue(item.make) === normMake)
      : inventory;
    setOptions(model, valuesFor('model', matchingMake), selectedModel);
    const normModel = model.value ? normalizeSearchValue(model.value) : '';
    const matchingModel = normModel
      ? matchingMake.filter(item => normalizeSearchValue(item.model) === normModel)
      : matchingMake;
    setOptions(year, valuesFor('year', matchingModel), selectedYear);
    make.disabled = !inventoryLoaded && !selectedMake;
    model.disabled = !make.value && !selectedModel;
    year.disabled = !model.value && !selectedYear;
    setVehicleLoadingState(!inventoryLoaded && !selectedMake);
  }

  updateParts(initialPart);
  updateVehicles(initial.make, initial.model, initial.year);
  make.addEventListener('change', () => {
    updateVehicles(make.value, '', '');
    if (make.value && !model.disabled) {
      openSelectDropdown(model);
    }
  });
  model.addEventListener('change', () => {
    updateVehicles(make.value, model.value, '');
    if (model.value && !year.disabled) {
      openSelectDropdown(year);
    }
  });
  year.addEventListener('change', () => {
    if (year.value && !category.value && !category.disabled) {
      openSelectDropdown(category);
    }
  });
  category.addEventListener('change', () => {
    updateParts();
    if (category.value && !part.disabled) {
      openSelectDropdown(part);
    }
  });
  const query = form.elements.q;
  if (query) {
    const headerSearch = document.getElementById('header-search-input');
    const mobileSearch = document.getElementById('mobile-search-input');
    query.value = params.get('q') || params.get('query') || '';
    headerSearch?.addEventListener('input', () => { query.value = headerSearch.value.trim(); });
    mobileSearch?.addEventListener('input', () => { query.value = mobileSearch.value.trim(); });
  }
  sharedListingsPromise.then(listings => {
    inventory = listings;
    inventoryLoaded = true;
    updateVehicles(make.value || initial.make, model.value || initial.model, year.value || initial.year);
  }).catch(error => {
    console.error('Could not load vehicle search options:', error);
    setVehicleLoadingState(false);
    form.querySelector('[data-search-error]').classList.remove('hidden');
  });
}
