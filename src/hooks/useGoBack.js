import { useLocation, useNavigate } from 'react-router-dom';

/**
 * Back to the previous screen, or to `fallback` when this screen was opened
 * directly (a reload or a link): then there is no earlier entry in the app,
 * and navigate(-1) would leave the app or do nothing.
 */
export function useGoBack(fallback) {
  const navigate = useNavigate();
  const location = useLocation();
  const goBack = () => (location.key === 'default' ? navigate(fallback, { replace: true }) : navigate(-1));
  return { navigate, goBack };
}
