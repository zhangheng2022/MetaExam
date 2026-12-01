import type { ComponentProps } from 'react';
import { Link, useLocation } from 'react-router';

type NavigationState = { returns?: Record<string, string> };
export function DetailLink(props: ComponentProps<typeof Link>) {
  const location = useLocation();
  const previous = location.state as NavigationState | null;
  return (
    <Link
      {...props}
      state={{
        ...location.state,
        ...props.state,
        returns: { ...previous?.returns, [location.pathname]: location.pathname + location.search },
      }}
    />
  );
}
export function useReturnPath(fallback: string) {
  const location = useLocation();
  const candidate = (location.state as NavigationState | null)?.returns?.[fallback];
  return candidate && (candidate === fallback || candidate.startsWith(fallback + '?'))
    ? candidate
    : fallback;
}
export function ReturnLink({ to, ...props }: ComponentProps<typeof Link> & { to: string }) {
  const location = useLocation();
  return <Link {...props} to={useReturnPath(to)} state={location.state} />;
}
