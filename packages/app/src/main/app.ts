/**
 * The main process is glue: it builds the core, serves the window's scheme,
 * registers the IPC channels and opens the window. Nothing here decides
 * anything about a conversation.
 */

import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  protocol,
  safeStorage,
  session,
  shell,
  Tray,
  utilityProcess,
  type MenuItemConstructorOptions,
  type NativeImage,
} from 'electron';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { bonaparteDataDir, createAgentHandler, createCore, withoutSecrets, type Core } from '@aparte/bonaparte-core';
import { terminal, terminalManifest } from '@aparte/bonaparte-plugin-terminal';
import { webSearch, webSearchManifest } from '@aparte/bonaparte-plugin-web-search';
import { browser, browserManifest } from '@aparte/bonaparte-plugin-browser';
import { createBuiltinBrowser } from './browser/service.js';
import { APP_EVENT, type AppEvent, type Locale } from '@aparte/bonaparte-shared';
import { registerAppProtocol } from './agent-protocol.js';
import { createVault } from './secrets.js';
import { e2eEngineDeps, e2ePickedFolder, e2eSearchEngine } from './e2e-engine.js';
import { createHiddenSearch, type SearchSession } from './search/hidden-page.js';
import { mainWords, type MainWords } from './i18n/index.js';
import { APP_ID } from './app-id.js';
import { registerAllChannels } from './ipc/index.js';
import { readUpdates } from './ipc/updates.js';
import { createAppUpdates, fakeUpdater, updaterKind, type UpdaterLike } from './updater.js';
import { createIpcRegistry } from './ipc/register.js';
import { stopEngineBeforeQuit } from './quit.js';
import { devServerUrlFrom, isTrustedOrigin } from './security.js';
import { applyLaunchAtLogin, claimSingleInstance, hideOnClose, revealWindow, windowProfile } from './startup.js';
import { createAttention, type Attention, type AttentionView } from './attention.js';
import { trayMenu, type EngineRow, type TrayActions, type TrayIcon, type Waiting } from './tray.js';
// The terminals' own process: built apart by electron-vite, its path given here.
import ptyProcessPath from './terminals/pty-process?modulePath';
import pluginProcessPath from './plugin-host/plugin-process?modulePath';
import { pluginProcessStarter, type UtilityProcessLike } from './plugin-host/process-host.js';
import { PLUGIN_SCHEME, servePluginFile } from './plugin-host/protocol.js';
// A path, not the package: the main build keeps packages outside, and only a file it bundles is read as text —
// `@aparte/core/styles.css?raw` stays an import at run time there. The frame's theme is the app's protocol
// (apartejs/aparte#260, not planned on aparté's side).
import kitStyles from '../../node_modules/@aparte/core/dist/index.css?raw';
import appTokens from '../renderer/src/theme/tokens.css?raw';
import { createTerminalService } from './terminals/pty-host.js';
import { findShells } from './terminals/shells.js';
import { createMainWindow } from './windows.js';
import { carriedRuntimeDir } from './vcruntime.js';
import { TITLE_BAR_HEIGHT, windowChrome } from './title-bar.js';

/** The language the person chose (the setting « language »), until it is read: the system's. */
let chosenLanguage: unknown = 'system';

/** The language of the interface: the person's choice, else French on a French system, English otherwise. */
function interfaceLocale(): Locale {
  const forced = process.env['BONAPARTE_LOCALE'];
  if (forced === 'fr' || forced === 'en') return forced;
  if (chosenLanguage === 'fr' || chosenLanguage === 'en') return chosenLanguage;
  return app.getLocale().toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

/** Kept here: a tray the garbage collector takes leaves the notification area. */
let tray: Tray | undefined;
/** Kept until they are clicked or closed: a notification the garbage collector takes loses its click. */
const banners = new Set<Notification>();

/** An icon of `resources/icons/` (task 8.5), at every scale it was drawn for; a file missing is left out, never fatal. */
function icon(name: string, sizes: readonly number[]): NativeImage {
  const path = (size: number): string => join(app.getAppPath(), 'resources', 'icons', `${name}-${size}.png`);
  const image = nativeImage.createFromPath(path(sizes[0]!));
  for (const size of sizes.slice(1)) {
    if (existsSync(path(size))) image.addRepresentation({ scaleFactor: size / sizes[0]!, buffer: readFileSync(path(size)) });
  }
  return image;
}

/**
 * Being noticed when the window is not in front of the person (task 8.5): the icon in the notification area and
 * its menu, the banners, the taskbar's badge — `attention.ts` decides, this draws. A test run puts nothing on the
 * person's screen: it gets the menu, the banners and the state, to drive and read them.
 */
function wireAttention(options: {
  core: Core;
  e2e: boolean;
  window: () => BrowserWindow | undefined;
  words: () => MainWords;
  reveal(): void;
  open(conversationId: string): void;
  /** The conversation the window shows, as it last said so. */
  shown(): string | null;
}): Attention {
  const { core, e2e } = options;
  const record = globalThis as {
    __bonaparteTray?: MenuItemConstructorOptions[];
    __bonaparteAttention?: { icon: TrayIcon; badge: AttentionView['badge'] };
    __bonaparteNotifications?: { title: string; body: string; conversationId: string; click(): void }[];
    __bonaparteFocused?: boolean;
  };
  const icons = e2e
    ? null
    : {
        tray: Object.fromEntries((['rest', 'waiting', 'failure', 'asleep'] as const).map((state) => [state, icon(`tray-${state}`, [16, 24, 32])])) as Record<TrayIcon, NativeImage>,
        badge: { waiting: icon('badge-waiting', [16, 32]), failure: icon('badge-failure', [16, 32]), done: icon('badge-done', [16, 32]) },
      };
  // The video memory of each model, read once from the core's list (a scan of the model folders).
  const vram = new Map<string, number | null>();
  const vramOf = async (path: string): Promise<number | null> => {
    if (!vram.has(path)) {
      const listed = await core.models().catch(() => []);
      for (const model of listed) vram.set(model.path, model.announcement?.vramBytes ?? null);
      if (!vram.has(path)) vram.set(path, null);
    }
    return vram.get(path) ?? null;
  };
  // The menu's « Ne pas déranger » reaches the attention it is part of.
  const self: { attention?: Attention } = {};
  const actions: TrayActions = {
    open: options.reveal,
    openConversation: options.open,
    release: () => void core.unloadModel().catch((error: unknown) => console.error('[bonaparte] the model was not released:', error)),
    quiet: () => void self.attention?.toggleQuiet(),
    quit: () => app.quit(),
  };
  if (icons) {
    tray = new Tray(icons.tray.rest);
    tray.setToolTip(options.words().tray.tooltip);
    tray.on('click', options.reveal);
  }
  self.attention = createAttention({
    words: options.words,
    setting: async (event) => {
      const value = await core.settings.get(`notifications.${event}`).catch(() => undefined);
      return value === 'banner' || value === 'badge' || value === 'off' ? value : 'banner';
    },
    focused: () => {
      if (e2e && typeof record.__bonaparteFocused === 'boolean') return record.__bonaparteFocused;
      const window = options.window();
      return Boolean(window && !window.isDestroyed() && window.isVisible() && window.isFocused());
    },
    shown: options.shown,
    now: () => Date.now(),
    waiting: async () => {
      const inbox = await core.inbox();
      const rows = new Map<string, Waiting>();
      for (const one of [...inbox.approvals, ...inbox.subagentRequests]) rows.set(one.conversationId, { conversationId: one.conversationId, title: one.title, what: 'approval' });
      for (const one of inbox.questions) if (!rows.has(one.conversationId)) rows.set(one.conversationId, { conversationId: one.conversationId, title: one.title, what: 'question' });
      return { rows: [...rows.values()], unread: inbox.unread.length };
    },
    log: (message) => console.error(message),
    engine: async (): Promise<EngineRow | null> => {
      const state = await core.engineState();
      if (state.model) {
        const status = state.status === 'ready' ? 'ready' : state.status === 'starting' ? 'starting' : 'stopped';
        return { name: state.model.name, status, vramBytes: state.mode === 'managed' && status === 'ready' ? await vramOf(state.model.path) : null };
      }
      return state.resume ? { name: state.resume.name, status: 'asleep', vramBytes: null } : null;
    },
    show: (note) => {
      const open = (): void => options.open(note.conversationId);
      if (e2e) {
        (record.__bonaparteNotifications ??= []).push({ ...note, click: open });
        return;
      }
      if (!Notification.isSupported()) return;
      const banner = new Notification({ title: note.title, body: note.body });
      banners.add(banner);
      const done = (): void => void banners.delete(banner);
      banner.on('click', () => {
        done();
        open();
      });
      banner.on('close', done);
      banner.on('failed', done);
      banner.show();
    },
    render: (view) => {
      const menu = trayMenu(options.words(), view, actions, process.platform);
      if (e2e) {
        record.__bonaparteTray = menu;
        record.__bonaparteAttention = { icon: view.icon, badge: view.badge };
        return;
      }
      tray?.setImage(icons!.tray[view.icon]);
      tray?.setContextMenu(Menu.buildFromTemplate(menu));
      tray?.setToolTip(view.badge?.text ?? options.words().tray.tooltip);
      const window = options.window();
      if (window && !window.isDestroyed()) window.setOverlayIcon(view.badge ? icons!.badge[view.badge.kind] : null, view.badge?.text ?? '');
    },
  });
  return self.attention;
}

/** A setting as the person left it; its default when the file cannot be read (the app starts anyway). */
async function setting(core: Core, key: string, fallback: boolean): Promise<boolean> {
  try {
    return (await core.settings.get(key)) === true;
  } catch (error) {
    console.error(`[bonaparte] the setting ${key} could not be read:`, error);
    return fallback;
  }
}

export async function startApp(options: { e2e: boolean }): Promise<void> {
  // In development, the dev server that serves the window; never in a packaged app.
  const devServerUrl = devServerUrlFrom(process.env, app.isPackaged);
  const dataDir = bonaparteDataDir();

  // One app per data folder: a second launch brings this window back, and quits.
  let window: BrowserWindow | undefined = undefined;
  const reveal = (): void => {
    if (window && !window.isDestroyed()) revealWindow(window, options.e2e);
  };
  const profile = windowProfile(dataDir);
  mkdirSync(profile, { recursive: true });
  if (!claimSingleInstance(app, profile, reveal)) return;

  await app.whenReady();

  // The icon in the notification area, the banners, the badge (task 8.5): made once the window exists.
  const noticing: { attention?: Attention; shown?: string | undefined } = {};
  // What the main process pushes to the window: a terminal's output, an agent's command.
  const push = (event: AppEvent): void => {
    if (window && !window.isDestroyed()) window.webContents.send(APP_EVENT, event);
  };
  // The terminals (task 6.6): the machine's shells, found once; node-pty in a process of its own.
  const shells = findShells(process.platform, process.env, existsSync);
  const engineDeps = e2eEngineDeps(process.env, options.e2e);
  const terminals = createTerminalService({
    shells: () => shells,
    // The terminals' process itself, not only its shells, without the app's secrets (audit 13.4).
    start: () => utilityProcess.fork(ptyProcessPath, [], { serviceName: 'bonaparte-terminals', stdio: 'ignore', env: withoutSecrets(process.env) }),
    env: () => withoutSecrets(process.env),
    home: engineDeps.home ?? homedir(),
    log: (message) => console.log(message),
  });
  if (options.e2e) (globalThis as { __bonaparteTerminals?: unknown }).__bonaparteTerminals = terminals;
  // The web search without a key (task 10.4): a hidden page of its own session, never shown. A test run reads
  // only a local engine of the test, or none.
  const engine = e2eSearchEngine(process.env, options.e2e);
  const hiddenSearch =
    engine === null
      ? null
      : createHiddenSearch({
          ...(engine ? { engine } : {}),
          session: () => session.fromPartition('bonaparte-search') as unknown as SearchSession,
          window: (own) =>
            new BrowserWindow({
              show: false,
              skipTaskbar: true,
              focusable: false,
              width: 1024,
              height: 768,
              webPreferences: {
                session: own as unknown as Electron.Session,
                sandbox: true,
                contextIsolation: true,
                nodeIntegration: false,
                images: false,
                backgroundThrottling: false,
              },
            }),
        });
  if (hiddenSearch) app.once('will-quit', () => hiddenSearch.dispose());
  // The built-in browser (task 10.1): its pages in a session of their own, on the main window.
  const builtinBrowser = createBuiltinBrowser({
    window: () => window,
    dataDir,
    changed: () => push({ kind: 'browser' }),
    opened: (conversationId) => push({ kind: 'browser-opened', conversationId }),
  });
  app.once('will-quit', () => builtinBrowser.dispose());
  // The end-to-end tests' handle (Playwright drives the window, not the native views): where the tab shown is, the
  // tabs of a conversation's pane, a click of the person's in a tab, and its picture.
  if (options.e2e) {
    const views = builtinBrowser.views;
    (globalThis as { __bonaparteBrowser?: unknown }).__bonaparteBrowser = {
      placement: () => views.placement(),
      states: (conversationId: string | null) => views.states(conversationId),
      click: (tabId: string, selector: string) => views.testClick(tabId, selector),
      capture: (tabId: string) => views.testCapture(tabId),
    };
  }
  const core = createCore({
    dataDir,
    // The services' keys (task 9.1): encrypted by the system, in one file of the data folder.
    secrets: createVault({ file: join(dataDir, 'vault.json'), safeStorage }),
    // The answers are written in the language of the interface.
    replyLanguage: () => (interfaceLocale() === 'fr' ? 'French' : 'English'),
    terminals,
    // The Visual C++ runtime llama.cpp's package lacks, put beside it when Windows has none as recent.
    llamaRuntime: { dir: carriedRuntimeDir(app.getAppPath(), existsSync) },
    // A plugin of a third party runs in a utility process of its own, kept to its own folder (task 11.1).
    pluginProcess: pluginProcessStarter({
      fork: (modulePath, args, forkOptions) => utilityProcess.fork(modulePath, args, forkOptions) as unknown as UtilityProcessLike,
      modulePath: pluginProcessPath,
      env: () => withoutSecrets(process.env),
    }),
    ...(hiddenSearch ? { webSearch: (query: string, max: number, signal?: AbortSignal) => hiddenSearch.search(query, max, signal) } : {}),
    browser: builtinBrowser.service,
    pluginEvent: (pluginId, instanceId, event, payload) => push({ kind: 'plugin', pluginId, instanceId, event, payload }),
    commandOutput: (conversationId, output) => push({ kind: 'command', conversationId, output }),
    resourcesChanged: (sample) => push({ kind: 'resources', sample }),
    engineChanged: () => {
      push({ kind: 'engine' });
      // The notification area says the engine's state too.
      void noticing.attention?.refresh();
    },
    ...engineDeps,
  });
  // The built-in plugins, built with the app.
  core.plugins.add(terminalManifest, { builtin: true });
  const activated = await core.plugins.activate('terminal', terminal);
  // Switched off by the person, a plugin does not start: only an error is said.
  if (activated.error) console.error(`[bonaparte] the terminal did not start: ${activated.error}`);
  // The web search (task 10.4): on by default, nothing leaving without asking.
  core.plugins.add(webSearchManifest, { builtin: true });
  const searching = await core.plugins.activate('web-search', webSearch);
  if (searching.error) console.error(`[bonaparte] the web search did not start: ${searching.error}`);
  core.plugins.add(browserManifest, { builtin: true });
  const browsing = await core.plugins.activate('browser', browser);
  if (browsing.error) console.error(`[bonaparte] the browser did not start: ${browsing.error}`);
  // The core's own entries on the Plugins page (« Sous-agents », « Scripts du projet », « Titres automatiques »).
  await core.plugins.activateBuiltinEntries();
  // The plugins the person added, each in its own process: those switched off stay so.
  await core.addedPlugins.start().catch((error: unknown) => console.error(`[bonaparte] the added plugins did not start: ${String(error)}`));
  // A plugin's view (task 11.2): its own files only, the kit's stylesheet and the app's tokens, a strict policy.
  protocol.handle(PLUGIN_SCHEME, async (request) => {
    const answer = await servePluginFile(request.url, {
      dirOf: (id, rev) => {
        if (rev) return null;
        const plugin = core.plugins.get(id);
        return plugin && !plugin.builtin && plugin.dir ? plugin.dir : null;
      },
      kitCss: `${kitStyles}
${appTokens}`,
    });
    return new Response(answer.body, { status: answer.status, headers: answer.headers });
  });
  registerAppProtocol({
    handler: createAgentHandler(core),
    rendererDir: join(import.meta.dirname, '..', 'renderer'),
    devServerUrl,
  });

  // The language before anything asks for it: the window's first words, the replies.
  chosenLanguage = await core.settings.get('language').catch(() => 'system');
  core.settings.onChange((key, value) => {
    if (key === 'language') chosenLanguage = value;
  });

  // What the plugins are, told to the window whoever changed it — the person, the model's tools, a process that
  // ended: one word for a burst of changes.
  let pluginsTold: ReturnType<typeof setTimeout> | null = null;
  core.plugins.onChange(() => {
    if (pluginsTold) return;
    pluginsTold = setTimeout(() => {
      pluginsTold = null;
      push({ kind: 'plugins' });
    }, 50);
  });

  // The app's own update (task 13.1): electron-updater in a packaged app; a test run's own; none in development.
  const kind = updaterKind({ e2e: options.e2e, packaged: app.isPackaged, windowsStore: process.windowsStore === true });
  const updater = kind === 'test' ? fakeUpdater(process.env) : kind === 'packaged' ? await packagedUpdater() : null;
  if (options.e2e && updater) (globalThis as { __bonaparteUpdater?: unknown }).__bonaparteUpdater = updater;
  const appUpdates = createAppUpdates({
    updater,
    current: __BONAPARTE_VERSION__,
    auto: () => setting(core, 'autoUpdateApp', false),
    whenIdle: () => core.whenIdle(),
    beforeInstall: () => core.stop(),
    log: (line) => console.error(line),
  });

  const ipc = createIpcRegistry({ ipcMain, isTrusted: (url) => isTrustedOrigin(url, devServerUrl) });
  registerAllChannels(ipc, core, {
    browser: builtinBrowser,
    updates: appUpdates,
    updatesChanged: () => push({ kind: 'updates' }),
    modelsChanged: () => push({ kind: 'models' }),
    // A change the person made is told before its answer: the window acts on it at once (a title provider, a pane).
    pluginsChanged: () => push({ kind: 'plugins' }),
    version: () => __BONAPARTE_VERSION__,
    locale: interfaceLocale,
    // The system's dialog for a program (task 12.3) — or the test's file in a test run.
    chooseFile: async () => {
      if (options.e2e) {
        const picked = process.env['BONAPARTE_E2E_PICK_FILE'];
        return picked && isAbsolute(picked) ? picked : null;
      }
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const properties: ('openFile')[] = ['openFile'];
      const filters = process.platform === 'win32' ? [{ name: 'llama.cpp', extensions: ['exe'] }] : [];
      const result = window ? await dialog.showOpenDialog(window, { properties, filters }) : await dialog.showOpenDialog({ properties, filters });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    // The system's folder dialog, over the window — or the test's folder in a test run.
    chooseFolder: async () => {
      const picked = e2ePickedFolder(process.env, options.e2e);
      if (picked !== undefined) return picked;
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const result = window
        ? await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] })
        : await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    // A test run opens no window of the system's: it notes that it would have.
    openDataFolder: async () => {
      if (options.e2e) {
        const record = globalThis as { __openedDataFolder?: string[] };
        (record.__openedDataFolder ??= []).push(dataDir);
        return;
      }
      const failed = await shell.openPath(dataDir);
      if (failed) throw new Error(failed);
    },
    // A conversation seen: a reply ready there leaves the taskbar's badge.
    seen: () => void noticing.attention?.refresh(),
    // What the person looks at: its events need no banner while the window is in front; another's do (audit C3).
    shown: (id) => {
      noticing.shown = id ?? undefined;
    },
    // The window's buttons in the app's colours (a test run notes them).
    titleBar: (colours) => {
      if (options.e2e) (globalThis as { __bonaparteTitleBar?: unknown }).__bonaparteTitleBar = colours;
      if (window && !window.isDestroyed() && windowChrome(process.platform).titleBarOverlay) {
        window.setTitleBarOverlay({ ...colours, height: TITLE_BAR_HEIGHT });
      }
    },
    ...(options.e2e ? { modesDelayMs: () => (globalThis as { __bonaparteModesDelayMs?: number }).__bonaparteModesDelayMs ?? 0 } : {}),
    // A pull request's page, which the core read.
    openLink: async (url) => {
      if (options.e2e) {
        const record = globalThis as { __openedLinks?: string[] };
        (record.__openedLinks ??= []).push(url);
        return;
      }
      await shell.openExternal(url);
    },
    // A conversation's own folder, which the core named.
    openFolder: async (path) => {
      if (options.e2e) {
        const record = globalThis as { __openedFolders?: string[] };
        (record.__openedFolders ??= []).push(path);
        return;
      }
      const failed = await shell.openPath(path);
      if (failed) throw new Error(failed);
    },
  });

  // The updates (task 13.1): asked at start then every six hours. A test run's own update is read at once; nothing else is asked.
  if (!options.e2e) {
    const checkUpdates = () =>
      void readUpdates(core, appUpdates, __BONAPARTE_VERSION__, true)
        .then(() => push({ kind: 'updates' }))
        .catch((error: unknown) => console.error('[bonaparte] the updates could not be checked:', error));
    setTimeout(checkUpdates, 30_000).unref();
    setInterval(checkUpdates, 6 * 60 * 60 * 1000).unref();
  }

  window = createMainWindow({ devServerUrl, e2e: options.e2e });
  // A test run's own update is read at once — once the window exists, so that what it pushes reaches it (a screen
  // mounted before the check, the first launch, hears it then; one mounted after reads it).
  if (options.e2e) void appUpdates.check().then(() => push({ kind: 'updates' }));
  // « Moniteur de ressources » (task 12.4): read while its entry is on, once a window shows it.
  core.resources.start();

  // Closing the window hides it while « close to the tray » says so: a reply goes on, the model stays.
  let closeToTray = await setting(core, 'closeToTray', true);
  hideOnClose(app, window, () => closeToTray);
  // « Launch at login »: told to the system by an installed app only.
  const loginItem = (enabled: boolean): boolean =>
    applyLaunchAtLogin(enabled, {
      packaged: app.isPackaged,
      e2e: options.e2e,
      setLoginItem: (settings) => app.setLoginItemSettings(settings),
    });
  loginItem(await setting(core, 'launchAtLogin', false));
  // Quitting saves the memory and stops the engine: said before anything else can go wrong (review of phase 8).
  app.on('window-all-closed', () => app.quit());
  stopEngineBeforeQuit(app, core);
  // Windows shows the banners of an app that has a name of its own.
  if (process.platform === 'win32' && !options.e2e) app.setAppUserModelId(app.isPackaged ? APP_ID : process.execPath);
  // A banner, or the menu of the icon, opens its conversation in the window — nothing more.
  const openConversation = (conversationId: string): void => {
    reveal();
    push({ kind: 'open', conversationId });
  };
  const noticed = wireAttention({
    core,
    e2e: options.e2e,
    window: () => window,
    words: () => mainWords(interfaceLocale()),
    reveal,
    open: openConversation,
    shown: () => noticing.shown ?? null,
  });
  noticing.attention = noticed;
  // None of these ever rejects (attention.ts logs what fails): the app goes on, whatever a drawing does.
  core.onTurnEnd((end) => void noticed.turnEnded(end));
  // Back in front of the window: a failure was seen, and what waits is read again.
  window.on('focus', () => {
    void noticed.focused();
    void noticed.refresh();
  });
  core.settings.onChange((key, value) => {
    if (key === 'closeToTray') closeToTray = value === true;
    if (key === 'launchAtLogin') loginItem(value === true);
    if (key === 'language' || key.startsWith('notifications.')) void noticed.refresh();
  });
  // The first drawing reads every conversation: the window does not wait for it.
  void noticed.refresh();
}

/** electron-updater, loaded only in a packaged app: the releases of the repository (electron-builder's `publish`). */
async function packagedUpdater(): Promise<UpdaterLike | null> {
  try {
    const { autoUpdater } = await import('electron-updater');
    return autoUpdater as unknown as UpdaterLike;
  } catch (error) {
    console.error('[bonaparte] the app cannot update itself:', error);
    return null;
  }
}
