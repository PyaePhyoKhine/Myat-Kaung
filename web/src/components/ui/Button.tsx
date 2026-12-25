import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger-ghost" | "danger";
export type ButtonSize = "sm" | "md";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children?: ReactNode;
};

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function Button({ variant = "secondary", size = "md", className, type = "button", children, ...rest }: ButtonProps) {
  return (
    <button type={type} className={cx("mk-btn", `mk-btn--${variant}`, `mk-btn--${size}`, className)} {...rest}>
      {children}
    </button>
  );
}
