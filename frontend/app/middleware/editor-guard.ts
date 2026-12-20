import { defineNuxtRouteMiddleware, navigateTo } from '#imports';
import { useWorkspaceShell } from '../composables/useWorkspaceShell';

const EDITOR_GUARD_TOAST_MESSAGE =
  'Select a hook or ready clip to open the editor.';

function hasNonEmptyQueryValue(value: unknown): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === 'string' && raw.trim().length > 0;
}

export default defineNuxtRouteMiddleware(to => {
  const hasJobId = hasNonEmptyQueryValue(to.query?.job_id);
  const hasReadyClipTarget =
    hasNonEmptyQueryValue(to.query?.folder) &&
    hasNonEmptyQueryValue(to.query?.clip_id);

  if (hasJobId || hasReadyClipTarget) {
    return;
  }

  useWorkspaceShell().showToast(EDITOR_GUARD_TOAST_MESSAGE, 'info');
  return navigateTo('/', { replace: true });
});
