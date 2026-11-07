import { fetchApprovedListings } from '/firebase-client.js';
import { normalizeSearchValue, LEGACY_CATEGORY_MAP, LEGACY_PART_MAP } from '/parts-search.js';
import { getCategories, getSubcategories } from '/product-categories.js';
import { parseYearField } from '/csv-import.js';
import { openSelectDropdown } from '/html-utils.js';

const forms = document.querySelectorAll('[data-parts-search]');
const params = new URLSearchParams(location.search);

function setOptions(select, entries, selected) {
  const first = select.options[0];
  select.replaceChildren(first);
  for (const { value, label } of entries) {
    const option = new Option(label, value);
    option.setAttribute('data-preserve-language', '');
    select.add(option);
  }
  const match = [...select.options].find(option => normalizeSearchValue(option.value) === normalizeSearchValue(selected));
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
  let inventory = [];
  let inventoryLoaded = false;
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
            if (!values.has(normalizeSearchValue(yr))) values.set(normalizeSearchValue(yr), yr);
          }
          continue;
        }
      }
      if (!values.has(normalizeSearchValue(value))) values.set(normalizeSearchValue(value), value);
    }
    return [...values.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map(value => ({ value, label: value }));
  }

  function updateVehicles(selectedMake, selectedModel, selectedYear) {
    setOptions(make, valuesFor('make', inventory), selectedMake);
    const matchingMake = inventory.filter(item => !make.value || normalizeSearchValue(item.make) === normalizeSearchValue(make.value));
    setOptions(model, valuesFor('model', matchingMake), selectedModel);
    const matchingModel = matchingMake.filter(item => !model.value || normalizeSearchValue(item.model) === normalizeSearchValue(model.value));
    setOptions(year, valuesFor('year', matchingModel), selectedYear);
    make.disabled = !inventoryLoaded && !selectedMake;
    model.disabled = !make.value && !selectedModel;
    year.disabled = !model.value && !selectedYear;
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
  category.addEventListener('change', () => {
    updateParts();
    if (category.value && !part.disabled) {
      openSelectDropdown(part);
    }
  });
  const query = form.elements.q;
  if (query) {
    const headerSearch = document.getElementById('header-search-input');
    query.value = params.get('q') || params.get('query') || '';
    headerSearch?.addEventListener('input', () => { query.value = headerSearch.value.trim(); });
  }
  fetchApprovedListings().then(listings => {
    inventory = listings;
    inventoryLoaded = true;
    updateVehicles(make.value || initial.make, model.value || initial.model, year.value || initial.year);
  }).catch(error => {
    console.error('Could not load vehicle search options:', error);
    form.querySelector('[data-search-error]').classList.remove('hidden');
  });
}
