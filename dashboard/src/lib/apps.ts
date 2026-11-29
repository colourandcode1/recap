/** The app menu's "All apps": every app in the database together (a website and its phone app, say). */
export const ALL_APPS = '*';

/** The p_app argument for the database functions, where null means every app. */
export const appArg = (appId: string): string | null => (appId === ALL_APPS ? null : appId);

/**
 * Which app the dashboard shows. It opens on all apps; an app picked from the menu stays picked while
 * it is still in the list. Databases from before the all-apps migration can only show one app at a
 * time, so they show the picked app or the one with the most sessions (`apps` comes busiest first).
 * Empty when there are no apps yet.
 */
export function chooseApp(picked: string | null, apps: string[], canShowAll: boolean): string {
  if (picked && picked !== ALL_APPS && apps.includes(picked)) return picked;
  if (!apps.length) return '';
  return canShowAll ? ALL_APPS : apps[0]!;
}
