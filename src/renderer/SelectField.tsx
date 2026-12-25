import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { CheckIcon, ChevronDownIcon } from './UiIcons';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

interface PopupPosition {
  left: number;
  top: number;
  width: number;
  placement: 'above' | 'below';
}

export function SelectField({
  options,
  name,
  label,
  ariaLabel,
  value,
  defaultValue,
  onChange,
  optional = false,
  compact = false,
  disabled = false,
  className = '',
  expanded,
  onExpandedChange,
}: {
  options: SelectOption[];
  name?: string;
  label?: string;
  ariaLabel?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  optional?: boolean;
  compact?: boolean;
  disabled?: boolean;
  className?: string;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const generatedId = useId().replace(/:/g, '');
  const triggerId = `select-${generatedId}`;
  const listId = `${triggerId}-options`;
  const rootRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const [internalValue, setInternalValue] = useState(defaultValue ?? options[0]?.value ?? '');
  const [internalOpen, setInternalOpen] = useState(false);
  const open = expanded ?? internalOpen;
  const setOpen = (next: boolean | ((current: boolean) => boolean)) => {
    const nextOpen = typeof next === 'function' ? next(open) : next;
    if (expanded === undefined) setInternalOpen(nextOpen);
    onExpandedChange?.(nextOpen);
  };
  const [activeIndex, setActiveIndex] = useState(-1);
  const [position, setPosition] = useState<PopupPosition | null>(null);
  const currentValue = value ?? internalValue;
  const selected = options.find((option) => option.value === currentValue) ?? options[0];

  function updatePosition() {
    const trigger = rootRef.current?.querySelector<HTMLButtonElement>('.punch-select-trigger');
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const desiredHeight = Math.min(280, options.length * 54 + 14);
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const placement = below < Math.min(180, desiredHeight) && above > below ? 'above' : 'below';
    const width = Math.min(Math.max(rect.width, compact ? 220 : rect.width), window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const top = placement === 'above' ? Math.max(12, rect.top - desiredHeight - 7) : rect.bottom + 7;
    setPosition({ left, top, width, placement });
  }

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const reposition = () => updatePosition();
    const closeOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !popupRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('mousedown', closeOutside);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('mousedown', closeOutside);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [open, options.length, compact]);

  useEffect(() => {
    if (!open) setActiveIndex(-1);
  }, [open]);

  function choose(next: string) {
    if (value === undefined) setInternalValue(next);
    onChange?.(next);
    setOpen(false);
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const selectedIndex = Math.max(0, options.findIndex((option) => option.value === currentValue));
      setOpen(true);
      setActiveIndex((current) => {
        const start = current < 0 ? selectedIndex : current;
        return event.key === 'ArrowDown' ? Math.min(start + 1, options.length - 1) : Math.max(start - 1, 0);
      });
    } else if ((event.key === 'Enter' || event.key === ' ') && open && activeIndex >= 0) {
      event.preventDefault();
      choose(options[activeIndex].value);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    } else if (event.key === 'Home' && open) {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End' && open) {
      event.preventDefault();
      setActiveIndex(options.length - 1);
    }
  }

  const popupStyle = position ? ({ left: position.left, top: position.top, width: position.width } as CSSProperties) : undefined;
  const popup = open && position ? createPortal(
    <div ref={popupRef} id={listId} data-dialog-focus-portal className={`punch-select-sheet ${position.placement}`} style={popupStyle} role="listbox" aria-label={ariaLabel ?? label ?? 'Options'}>
      {options.map((option, index) => (
        <button
          id={`${listId}-${index}`}
          type="button"
          role="option"
          aria-selected={option.value === currentValue}
          className={index === activeIndex ? 'active' : ''}
          tabIndex={-1}
          key={option.value}
          onMouseEnter={() => setActiveIndex(index)}
          onClick={() => choose(option.value)}
        >
          <span><strong>{option.label}</strong>{option.description && <small>{option.description}</small>}</span>
          {option.value === currentValue && <span className="select-check"><CheckIcon /></span>}
        </button>
      ))}
    </div>,
    document.body,
  ) : null;

  return <div ref={rootRef} className={`punch-select-field${compact ? ' compact' : ''}${className ? ` ${className}` : ''}`}>
    {label && <label htmlFor={triggerId}><span>{label} {optional && <em>optional</em>}</span></label>}
    {name && <input type="hidden" name={name} value={currentValue} />}
    <button
      id={triggerId}
      type="button"
      className="punch-select-trigger"
      aria-label={ariaLabel}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={open ? listId : undefined}
      aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
      disabled={disabled}
      onClick={() => setOpen((current) => !current)}
      onKeyDown={navigate}
    >
      <span>{selected?.label ?? 'Choose an option'}</span><span className="select-chevron"><ChevronDownIcon /></span>
    </button>
    {popup}
  </div>;
}
