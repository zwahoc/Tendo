import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { CourseCatalogEntry } from '../shared/contracts';
import { ChevronDownIcon } from './UiIcons';

export function CoursePickerField({
  options,
  value,
  defaultValue = '',
  onChange,
  onSelect,
  label = 'Course code',
  optional = false,
  required = false,
  idPrefix = 'course',
}: {
  options: CourseCatalogEntry[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  onSelect?: (course: CourseCatalogEntry) => void;
  label?: string;
  optional?: boolean;
  required?: boolean;
  idPrefix?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [internalValue, setInternalValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const currentValue = value ?? internalValue;
  const inputId = `${idPrefix}-course-code`;
  const listId = `${idPrefix}-course-options`;
  const filtered = useMemo(() => {
    const query = currentValue.trim().toLowerCase();
    return [...options]
      .sort((left, right) => Number(right.pinned) - Number(left.pinned) || left.courseCode.localeCompare(right.courseCode))
      .filter((option) => !query
        || option.courseCode.toLowerCase().includes(query)
        || option.courseName?.toLowerCase().includes(query))
      .slice(0, 12);
  }, [currentValue, options]);

  useEffect(() => {
    const closeOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, []);

  useEffect(() => setActiveIndex(-1), [currentValue]);

  function setCourseCode(next: string) {
    const normalized = next.toUpperCase();
    if (value === undefined) setInternalValue(normalized);
    onChange?.(normalized);
  }

  function choose(option: CourseCatalogEntry) {
    setCourseCode(option.courseCode);
    onSelect?.(option);
    setOpen(false);
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((current) => Math.min(current + 1, filtered.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((current) => Math.max(current - 1, 0));
    } else if (event.key === 'Enter' && open && activeIndex >= 0 && filtered[activeIndex]) {
      event.preventDefault();
      choose(filtered[activeIndex]);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  return (
    <div className="course-code-field" ref={rootRef}>
      <label htmlFor={inputId}><span>{label} {optional && <em>optional</em>}</span></label>
      <span className={`course-combobox${open ? ' open' : ''}`}>
        <input
          id={inputId}
          name="courseCode"
          value={currentValue}
          required={required}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={activeIndex >= 0 ? `${idPrefix}-course-option-${activeIndex}` : undefined}
          placeholder="Type or choose a saved course"
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onChange={(event) => { setCourseCode(event.target.value); setOpen(true); }}
          onKeyDown={navigate}
        />
        <button type="button" aria-label={open ? 'Hide saved courses' : 'Show saved courses'} onClick={() => setOpen((current) => !current)}><ChevronDownIcon /></button>
      </span>
      {open && (
        <div className="course-option-sheet" id={listId} role="listbox" aria-label="Saved courses">
          {filtered.length > 0 ? filtered.map((option, index) => (
            <button
              id={`${idPrefix}-course-option-${index}`}
              type="button"
              role="option"
              aria-label={`${option.courseCode} ${option.courseName ?? 'Saved manually'}`}
              aria-selected={currentValue === option.courseCode}
              className={index === activeIndex ? 'active' : ''}
              key={option.courseCode}
              tabIndex={-1}
              onMouseEnter={() => setActiveIndex(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
            >
              <span><strong>{option.courseCode}</strong><small>{option.courseName ?? 'Saved manually'}</small></span>
            </button>
          )) : (
            <div className="course-option-empty"><strong>New course code</strong><span>Keep typing. The new code will be saved to this account with the item.</span></div>
          )}
        </div>
      )}
    </div>
  );
}
