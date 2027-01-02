"use client";

import { useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { authButtonCls, authFocusCls, authInputCls } from "@/components/auth-styles";

// The boxes, buttons and messages of the sign-in, sign-up and password pages.

type FieldProps = Omit<React.ComponentProps<"input">, "id"> & { id: string; label: string; hint?: React.ReactNode };

export function AuthField({ id, label, hint, type, ...props }: FieldProps) {
  const [shown, setShown] = useState(false);
  const password = type === "password";
  const input = useRef<HTMLInputElement>(null);

  // Text typed or filled in by a password manager before React starts never
  // fires onChange: the box looks full but the form would send it empty.
  useEffect(() => {
    const el = input.current!;
    if (el.value !== String(props.value ?? props.defaultValue ?? ""))
      props.onChange?.({ target: el, currentTarget: el } as React.ChangeEvent<HTMLInputElement>);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only what was there at the start
  }, []);

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-gray-200">
        {label}
      </label>
      <div className="relative">
        <input
          ref={input}
          id={id}
          type={password && shown ? "text" : type}
          aria-describedby={hint ? `${id}-hint` : undefined}
          {...props}
          className={`${authInputCls} ${password ? "pr-16" : ""}`}
        />
        {password && (
          <button
            type="button"
            onClick={() => setShown(!shown)}
            aria-controls={id}
            aria-label={shown ? "Hide password" : "Show password"}
            className={`absolute inset-y-0 right-0 rounded-lg px-3 text-sm text-gray-300 hover:text-white ${authFocusCls}`}
          >
            {shown ? "Hide" : "Show"}
          </button>
        )}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-gray-400 [overflow-wrap:anywhere]">
          {hint}
        </p>
      )}
    </div>
  );
}

export function AuthError({ children }: { children: React.ReactNode }) {
  return children ? (
    <p role="alert" className="text-sm text-red-300">
      {children}
    </p>
  ) : null;
}

export function AuthSubmit({
  pending,
  disabled = false,
  children,
}: {
  pending: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button type="submit" disabled={pending || disabled} className={authButtonCls}>
      {pending && <Spinner />}
      {children}
    </button>
  );
}
