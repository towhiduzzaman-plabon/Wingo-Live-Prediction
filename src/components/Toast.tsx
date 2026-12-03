interface ToastProps {
  message: string | null;
}

export function Toast({ message }: ToastProps) {
  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 max-w-xs rounded-xl glass-toast text-white dark:text-slate-950 px-4 py-2.5 text-sm font-medium transition-opacity duration-200"
    >
      {message}
    </div>
  );
}
