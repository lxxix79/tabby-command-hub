import {
  ApplicationRef,
  ComponentRef,
  EnvironmentInjector,
  Injectable,
  NgZone,
  OnDestroy,
  Type,
  createComponent,
} from '@angular/core'
import { Subject, Subscription } from 'rxjs'
import {
  AppService,
  BaseTabComponent,
  ConfigService,
  HotkeysService,
  NotificationsService,
  SplitTabComponent,
} from 'tabby-core'
import { SettingsTabComponent } from 'tabby-settings'
import { BaseTerminalTabComponent } from 'tabby-terminal'
import { I18nKey, Language, translate } from '../i18n'
import {
  CommandGroup,
  CommandHubConfig,
  CommandItem,
  DEFAULT_CONFIG,
  ImportedGroup,
  MAX_INPUT_BAR_HEIGHT,
  MIN_INPUT_BAR_HEIGHT,
  SendTarget,
  generateId,
  parseExecutionSteps,
} from '../models'

@Injectable({ providedIn: 'root' })
export class CommandHubService implements OnDestroy {
  readonly stateChanged$ = new Subject<void>()
  private barRef: ComponentRef<any> | null = null
  private hostEl: HTMLElement | null = null
  private subs = new Subscription()
  private splitFocusSub: Subscription | null = null
  private mountTimer: any = null
  private mounted = false
  private hotkeysSuspended = false

  constructor(
    private app: AppService,
    public config: ConfigService,
    private hotkeys: HotkeysService,
    private notifications: NotificationsService,
    private appRef: ApplicationRef,
    private envInjector: EnvironmentInjector,
    private ngZone: NgZone,
  ) {}

  get store(): CommandHubConfig {
    if (!this.config.store) {
      return DEFAULT_CONFIG
    }
    if (!this.config.store.commandHub) {
      this.config.store.commandHub = JSON.parse(JSON.stringify(DEFAULT_CONFIG))
    }
    const cfg = this.config.store.commandHub as CommandHubConfig
    if (!cfg.language) cfg.language = 'zh'
    if (cfg.showInputBar === undefined) cfg.showInputBar = true
    if (!cfg.inputBarHeight || cfg.inputBarHeight < MIN_INPUT_BAR_HEIGHT) {
      cfg.inputBarHeight = MIN_INPUT_BAR_HEIGHT
    }
    if (!cfg.sendTarget) cfg.sendTarget = 'current'
    if (!cfg.maxHistorySize || cfg.maxHistorySize < 10) cfg.maxHistorySize = 100
    if (!Array.isArray(cfg.commandHistory)) cfg.commandHistory = []
    if (!Array.isArray(cfg.groups) || cfg.groups.length === 0) {
      cfg.groups = JSON.parse(JSON.stringify(DEFAULT_CONFIG.groups))
    }
    if (!cfg.activeGroupId || !cfg.groups.some(g => g.id === cfg.activeGroupId)) {
      cfg.activeGroupId = cfg.groups[0].id
    }
    return cfg
  }

  get activeGroup(): CommandGroup {
    const cfg = this.store
    return cfg.groups.find(g => g.id === cfg.activeGroupId) || cfg.groups[0]
  }

  t(key: I18nKey, params?: Record<string, string | number>): string {
    return translate(this.store.language, key, params)
  }

  setLanguage(lang: Language): void {
    this.store.language = lang
    this.save()
  }

  init(barComponentType: Type<any>): void {
    if (this.mounted) return
    this.mounted = true

    this.subs.add(
      this.hotkeys.hotkey$.subscribe(hotkey => {
        if (hotkey === 'command-hub:toggle-bar') {
          this.toggleCollapsed()
        } else if (hotkey === 'command-hub:toggle-input') {
          this.toggleInputBar()
        }
      }),
    )

    this.subs.add(
      this.app.activeTabChange$.subscribe(tab => {
        this.bindSplitFocusWatcher(tab)
        this.autoMatchGroupForTab(tab)
      }),
    )

    this.subs.add(
      this.config.changed$.subscribe(() => {
        this.stateChanged$.next()
      }),
    )

    let attempts = 0
    const tryMount = () => {
      if (this.barRef) return
      const appRoot = document.querySelector('app-root') as HTMLElement | null
      if (!appRoot) {
        if (attempts++ < 60) {
          this.mountTimer = setTimeout(tryMount, 250)
        }
        return
      }

      this.ngZone.run(() => {
        this.hostEl = document.createElement('tabby-command-hub-host')
        this.hostEl.style.display = 'block'
        this.hostEl.style.flex = '0 0 auto'
        this.hostEl.style.width = '100%'
        this.hostEl.style.zIndex = '60'
        appRoot.appendChild(this.hostEl)

        this.barRef = createComponent(barComponentType, {
          environmentInjector: this.envInjector,
          hostElement: this.hostEl,
        })
        this.appRef.attachView(this.barRef.hostView)
        this.barRef.changeDetectorRef.detectChanges()
        this.notifyResize()
      })
    }

    const startMount = () => {
      this.mountTimer = setTimeout(tryMount, 100)
    }

    if (this.config.store) {
      startMount()
    } else {
      this.subs.add(this.config.ready$.subscribe(() => startMount()))
    }
  }

  ngOnDestroy(): void {
    this.resumeHotkeys()
    clearTimeout(this.mountTimer)
    this.subs.unsubscribe()
    this.splitFocusSub?.unsubscribe()
    if (this.barRef) {
      this.appRef.detachView(this.barRef.hostView)
      this.barRef.destroy()
      this.barRef = null
    }
    this.hostEl?.remove()
    this.hostEl = null
  }

  save(triggerResize = true): void {
    this.config.save()
    this.stateChanged$.next()
    if (triggerResize) {
      this.notifyResize()
    }
  }

  notifyResize(): void {
    setTimeout(() => {
      window.dispatchEvent(new Event('resize'))
    }, 60)
  }

  isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false
    if (target.isContentEditable) return true
    const tag = target.tagName
    if (tag === 'TEXTAREA') return true
    if (tag === 'INPUT') {
      const type = ((target as HTMLInputElement).type || 'text').toLowerCase()
      return !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color', 'range'].includes(type)
    }
    return false
  }

  isElementInsideCommandHub(node: Node | null): boolean {
    if (!node) return false
    const el = node instanceof Element ? node : node.parentElement
    if (!el) return false
    return Boolean(
      el.closest('tabby-command-hub-host, tabby-command-hub-bar, .ch-overlay-portal, tabby-command-hub-settings'),
    )
  }

  suspendHotkeys(): void {
    if (this.hotkeysSuspended) return
    this.hotkeysSuspended = true
    try {
      this.hotkeys.clearCurrentKeystrokes()
      this.hotkeys.disable()
    } catch {
      this.hotkeysSuspended = false
    }
  }

  resumeHotkeys(): void {
    if (!this.hotkeysSuspended) return
    this.hotkeysSuspended = false
    try {
      this.hotkeys.clearCurrentKeystrokes()
      this.hotkeys.enable()
    } catch {
      // ignore
    }
  }

  clearHotkeysBuffer(): void {
    try {
      this.hotkeys.clearCurrentKeystrokes()
    } catch {
      // ignore
    }
  }

  syncHotkeySuspension(): void {
    const active = document.activeElement
    if (this.isEditableTarget(active) && this.isElementInsideCommandHub(active)) {
      this.suspendHotkeys()
    } else {
      this.resumeHotkeys()
    }
  }

  toggleCollapsed(): void {
    this.store.collapsed = !this.store.collapsed
    this.save()
    setTimeout(() => this.syncHotkeySuspension(), 0)
  }

  toggleInputBar(): void {
    this.store.showInputBar = !this.store.showInputBar
    this.save()
    setTimeout(() => this.syncHotkeySuspension(), 0)
  }

  setInputBarHeight(height: number, persist = true): void {
    const clamped = Math.max(MIN_INPUT_BAR_HEIGHT, Math.min(MAX_INPUT_BAR_HEIGHT, Math.round(height)))
    this.store.inputBarHeight = clamped
    if (persist) {
      this.save()
    } else {
      this.stateChanged$.next()
    }
  }

  setSendTarget(target: 'current' | 'current-tab'): void {
    this.store.sendTarget = target
    this.save(false)
  }

  setActiveGroup(groupId: string): void {
    if (this.store.groups.some(g => g.id === groupId)) {
      this.store.activeGroupId = groupId
      this.save(false)
    }
  }

  addHistory(command: string): void {
    const trimmed = command.trim()
    if (!trimmed) return
    const list = this.store.commandHistory
    const existingIdx = list.indexOf(trimmed)
    if (existingIdx >= 0) {
      list.splice(existingIdx, 1)
    }
    list.unshift(trimmed)
    const maxLen = this.store.maxHistorySize || 100
    if (list.length > maxLen) {
      list.length = maxLen
    }
    this.save(false)
  }

  clearHistory(): void {
    this.store.commandHistory = []
    this.save(false)
    this.notifications.info(this.t('noticeHistoryCleared'))
  }

  addGroup(name: string, matchPattern = ''): CommandGroup {
    const group: CommandGroup = {
      id: generateId('grp'),
      name: name.trim() || this.t('newGroupDefault'),
      matchPattern: matchPattern.trim(),
      commands: [],
    }
    this.store.groups.push(group)
    this.store.activeGroupId = group.id
    this.save()
    return group
  }

  deleteGroup(groupId: string): void {
    if (this.store.groups.length <= 1) {
      this.notifications.notice(this.t('noticeMinOneGroup'))
      return
    }
    this.store.groups = this.store.groups.filter(g => g.id !== groupId)
    if (this.store.activeGroupId === groupId) {
      this.store.activeGroupId = this.store.groups[0].id
    }
    this.save()
  }

  reorderGroups(fromIdx: number, toIdx: number): void {
    const groups = this.store.groups
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= groups.length || toIdx >= groups.length) {
      return
    }
    const [moved] = groups.splice(fromIdx, 1)
    groups.splice(toIdx, 0, moved)
    this.save()
  }

  upsertCommand(groupId: string, item: Partial<CommandItem> & { name: string; command: string }): void {
    const group = this.store.groups.find(g => g.id === groupId) || this.activeGroup
    if (item.id) {
      const existing = group.commands.find(c => c.id === item.id)
      if (existing) {
        Object.assign(existing, item)
        this.save()
        return
      }
    }
    group.commands.push({
      id: generateId('cmd'),
      name: item.name.trim(),
      command: item.command,
      appendNewline: item.appendNewline ?? true,
      confirm: item.confirm ?? false,
      color: item.color ?? '',
      lineDelayMs: item.lineDelayMs,
      description: item.description,
    })
    this.save()
  }

  duplicateCommand(groupId: string, cmdId: string): void {
    const group = this.store.groups.find(g => g.id === groupId)
    if (!group) return
    const idx = group.commands.findIndex(c => c.id === cmdId)
    if (idx < 0) return
    const copy: CommandItem = {
      ...JSON.parse(JSON.stringify(group.commands[idx])),
      id: generateId('cmd'),
      name: `${group.commands[idx].name} (2)`,
    }
    group.commands.splice(idx + 1, 0, copy)
    this.save()
  }

  deleteCommand(groupId: string, cmdId: string): void {
    const group = this.store.groups.find(g => g.id === groupId)
    if (!group) return
    group.commands = group.commands.filter(c => c.id !== cmdId)
    this.save()
  }

  reorderCommands(groupId: string, fromIdx: number, toIdx: number): void {
    const group = this.store.groups.find(g => g.id === groupId)
    if (!group) return
    const list = group.commands
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= list.length || toIdx >= list.length) {
      return
    }
    const [moved] = list.splice(fromIdx, 1)
    list.splice(toIdx, 0, moved)
    this.save()
  }

  moveCommandToGroup(fromGroupId: string, cmdId: string, toGroupId: string): void {
    if (fromGroupId === toGroupId) return
    const fromGroup = this.store.groups.find(g => g.id === fromGroupId)
    const toGroup = this.store.groups.find(g => g.id === toGroupId)
    if (!fromGroup || !toGroup) return

    const idx = fromGroup.commands.findIndex(c => c.id === cmdId)
    if (idx < 0) return
    const [cmd] = fromGroup.commands.splice(idx, 1)
    toGroup.commands.push(cmd)
    this.save()
    this.notifications.info(this.t('noticeMovedCmd', { cmd: cmd.name, group: toGroup.name }))
  }

  importGroups(imported: ImportedGroup[], targetGroupId: string | 'keep'): number {
    let count = 0
    for (const grp of imported) {
      const selectedCmds = grp.commands.filter(c => c.selected !== false)
      if (selectedCmds.length === 0) continue

      let target: CommandGroup | undefined
      if (targetGroupId === 'keep') {
        target = this.store.groups.find(g => g.name === grp.name)
        if (!target) {
          target = {
            id: generateId('grp'),
            name: grp.name,
            matchPattern: '',
            commands: [],
          }
          this.store.groups.push(target)
        }
      } else {
        target = this.store.groups.find(g => g.id === targetGroupId) || this.activeGroup
      }

      for (const c of selectedCmds) {
        target.commands.push({
          id: generateId('cmd'),
          name: c.name,
          command: c.command,
          appendNewline: c.appendNewline,
          confirm: Boolean(c.confirm),
          color: c.color || '',
          description: c.description,
        })
        count++
      }
    }

    if (count > 0) {
      this.save()
    }
    return count
  }

  private isTerminalTab(tab: any): tab is BaseTerminalTabComponent<any> {
    return Boolean(tab && (tab instanceof BaseTerminalTabComponent || typeof tab.sendInput === 'function'))
  }

  getFocusedTerminal(): BaseTerminalTabComponent<any> | null {
    const active = this.app.activeTab
    if (!active) return null
    if (active instanceof SplitTabComponent) {
      const focused = active.getFocusedTab()
      if (this.isTerminalTab(focused)) return focused
      const firstTerm = active.getAllTabs().find(t => this.isTerminalTab(t))
      return (firstTerm as any) || null
    }
    return this.isTerminalTab(active) ? active : null
  }

  getCurrentTabTerminals(): BaseTerminalTabComponent<any>[] {
    const active = this.app.activeTab
    if (!active) return []
    if (active instanceof SplitTabComponent) {
      return active.getAllTabs().filter(t => this.isTerminalTab(t)) as BaseTerminalTabComponent<any>[]
    }
    return this.isTerminalTab(active) ? [active] : []
  }

  getAllTerminals(): BaseTerminalTabComponent<any>[] {
    const result: BaseTerminalTabComponent<any>[] = []
    for (const tab of this.app.tabs) {
      if (tab instanceof SplitTabComponent) {
        for (const sub of tab.getAllTabs()) {
          if (this.isTerminalTab(sub)) result.push(sub)
        }
      } else if (this.isTerminalTab(tab)) {
        result.push(tab)
      }
    }
    return result
  }

  getTargetTerminals(target: SendTarget): BaseTerminalTabComponent<any>[] {
    if (target === 'all') return this.getAllTerminals()
    if (target === 'current-tab') return this.getCurrentTabTerminals()
    const focused = this.getFocusedTerminal()
    return focused ? [focused] : []
  }

  private bindSplitFocusWatcher(tab: BaseTabComponent | null): void {
    this.splitFocusSub?.unsubscribe()
    this.splitFocusSub = null
    if (tab instanceof SplitTabComponent && tab.focusChanged$) {
      this.splitFocusSub = tab.focusChanged$.subscribe(focused => {
        this.autoMatchGroupForTab(focused)
      })
    }
  }

  private autoMatchGroupForTab(tab: BaseTabComponent | null): void {
    if (!this.store.autoSwitchGroup || !tab) return
    let targetTab: any = tab
    if (tab instanceof SplitTabComponent) {
      targetTab = tab.getFocusedTab() || tab
    }
    if (!this.isTerminalTab(targetTab)) return

    const candidates = [
      targetTab.title || '',
      targetTab.profile?.name || '',
      targetTab.profile?.options?.host || '',
    ].filter(Boolean)

    if (candidates.length === 0) return

    for (const group of this.store.groups) {
      const pattern = (group.matchPattern || '').trim()
      if (!pattern) continue
      try {
        const regex = new RegExp(pattern, 'i')
        if (candidates.some(text => regex.test(text))) {
          if (this.store.activeGroupId !== group.id) {
            this.store.activeGroupId = group.id
            this.stateChanged$.next()
          }
          return
        }
      } catch {
        const lower = pattern.toLowerCase()
        if (candidates.some(text => text.toLowerCase().includes(lower))) {
          if (this.store.activeGroupId !== group.id) {
            this.store.activeGroupId = group.id
            this.stateChanged$.next()
          }
          return
        }
      }
    }
  }

  async executeRenderedCommand(
    renderedCommand: string,
    appendNewline: boolean,
    lineDelayMs: number | undefined,
    target: SendTarget,
    options?: { keepFocus?: boolean; recordHistory?: boolean; parseEscapes?: boolean },
  ): Promise<void> {
    const targets = this.getTargetTerminals(target)
    if (targets.length === 0) {
      this.notifications.error(this.t('noticeNoTerminal'))
      return
    }

    if (options?.recordHistory) {
      this.addHistory(renderedCommand)
    }

    const delay = lineDelayMs ?? this.store.defaultLineDelayMs ?? 120
    const steps = parseExecutionSteps(
      renderedCommand,
      appendNewline,
      delay,
      options?.parseEscapes ?? true,
    )

    for (const step of steps) {
      if (step.type === 'delay') {
        await new Promise(resolve => setTimeout(resolve, step.ms))
      } else if (step.value) {
        for (const term of targets) {
          try {
            term.sendInput(step.value)
          } catch (err) {
            console.error('[CommandHub] sendInput failed:', err)
          }
        }
      }
    }

    if (!options?.keepFocus) {
      this.resumeHotkeys()
      const focused = this.getFocusedTerminal()
      focused?.frontend?.focus()
    }

    if (target !== 'current' && targets.length > 1) {
      this.notifications.info(this.t('noticeSentCount', { count: targets.length }))
    }
  }

  openSettings(): void {
    try {
      const existing = this.app.tabs.find(t => t instanceof SettingsTabComponent) as
        | SettingsTabComponent
        | undefined
      if (existing) {
        existing.activeTab = 'command-hub'
        this.app.selectTab(existing)
        return
      }
      this.app.openNewTabRaw({
        type: SettingsTabComponent,
        inputs: { activeTab: 'command-hub' },
      })
    } catch {
      this.notifications.notice(this.t('noticeOpenSettingsHint'))
    }
  }
}
