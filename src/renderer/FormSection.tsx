import type { ReactNode } from 'react';

export function FormSection({ step, title, optional = false, children, className = '' }: {
  step: string;
  title: string;
  optional?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`guided-form-section${className ? ` ${className}` : ''}`}>
      <strong className="guided-form-section-heading">
        <span>{step}</span>
        <span>{title}{optional && <em>optional</em>}</span>
      </strong>
      {children}
    </section>
  );
}
