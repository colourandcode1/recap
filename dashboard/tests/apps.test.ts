import { describe, expect, it } from 'vitest';
import { ALL_APPS, appArg, chooseApp } from '../src/lib/apps';

describe('which app the dashboard shows', () => {
  const apps = ['site', 'phone'];

  it('opens on all apps', () => {
    expect(chooseApp(null, apps, true)).toBe(ALL_APPS);
    expect(chooseApp(ALL_APPS, apps, true)).toBe(ALL_APPS);
    expect(chooseApp(null, ['site'], true)).toBe(ALL_APPS);
  });

  it('keeps an app picked from the menu while it is still there', () => {
    expect(chooseApp('phone', apps, true)).toBe('phone');
    expect(chooseApp('gone', apps, true)).toBe(ALL_APPS);
  });

  it('shows one app at a time on a database from before the all-apps migration', () => {
    expect(chooseApp(null, apps, false)).toBe('site');
    expect(chooseApp(ALL_APPS, apps, false)).toBe('site');
    expect(chooseApp('phone', apps, false)).toBe('phone');
  });

  it('shows nothing before the first session', () => {
    expect(chooseApp(null, [], true)).toBe('');
    expect(chooseApp('site', [], false)).toBe('');
  });

  it('asks the database for every app with a null app', () => {
    expect(appArg(ALL_APPS)).toBeNull();
    expect(appArg('site')).toBe('site');
  });
});
