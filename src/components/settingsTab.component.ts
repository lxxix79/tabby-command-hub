import { ChangeDetectorRef, Component, Injectable, OnDestroy, OnInit } from '@angular/core'
import { Subscription } from 'rxjs'
import { NotificationsService } from 'tabby-core'
import { SettingsTabProvider } from 'tabby-settings'
import { COLOR_PRESETS, CommandGroup, ImportFormat, ImportedGroup } from '../models'
import {
  decodeFileBuffer,
  exportToCsv,
  exportToJson,
  parseImportContent,
  parseQuickCmdsFromConfig,
} from '../parsers'
import { CommandHubService } from '../services/commandHub.service'

@Component({
  selector: 'tabby-command-hub-settings',
  template: `
    <div class="chs-root">
      <div class="chs-header">
        <h3 style="margin: 0">Command Hub</h3>
        <div class="chs-segmented">
          <button [class.active]="hub.store.language === 'zh'" (click)="hub.setLanguage('zh')">中文</button>
          <button [class.active]="hub.store.language === 'en'" (click)="hub.setLanguage('en')">English</button>
        </div>
      </div>

      <div class="chs-segmented chs-tabs">
        <button [class.active]="activeTab === 'manage'" (click)="activeTab = 'manage'">{{ hub.t('tabManage') }}</button>
        <button [class.active]="activeTab === 'import'" (click)="activeTab = 'import'">{{ hub.t('tabImport') }}</button>
        <button [class.active]="activeTab === 'general'" (click)="activeTab = 'general'">{{ hub.t('tabGeneral') }}</button>
      </div>

      <div *ngIf="activeTab === 'manage'" class="chs-manage-grid">
        <div class="chs-col-left">
          <div class="chs-sec-head">
            <strong>{{ hub.t('secGroups') }}</strong>
            <button class="chs-glass-btn primary" (click)="addNewGroup()">{{ hub.t('btnNew') }}</button>
          </div>
          <div
            *ngFor="let g of hub.store.groups; let gi = index"
            class="chs-group-card"
            [class.active]="selectedGroup?.id === g.id"
            (click)="selectGroup(g)"
          >
            <div class="chs-group-card-top">
              <span class="chs-group-name">{{ g.name }} ({{ g.commands.length }})</span>
              <div class="chs-mini-ops" (click)="$event.stopPropagation()">
                <button class="chs-mini-btn" [disabled]="gi === 0" (click)="hub.reorderGroups(gi, gi - 1)">↑</button>
                <button class="chs-mini-btn" [disabled]="gi === hub.store.groups.length - 1" (click)="hub.reorderGroups(gi, gi + 1)">↓</button>
                <button class="chs-mini-btn danger" (click)="removeGroup(g)">×</button>
              </div>
            </div>
            <div class="chs-match-hint" *ngIf="g.matchPattern">{{ hub.t('autoMatchPrefix') }}: {{ g.matchPattern }}</div>
          </div>
        </div>

        <div class="chs-col-right" *ngIf="selectedGroup">
          <div class="chs-group-meta">
            <div class="chs-field flex-1">
              <label>{{ hub.t('fieldGroupName') }}</label>
              <input class="chs-input" [(ngModel)]="selectedGroup.name" (ngModelChange)="hub.save()" />
            </div>
            <div class="chs-field flex-1">
              <label>{{ hub.t('fieldMatchPattern') }}</label>
              <input
                class="chs-input"
                [(ngModel)]="selectedGroup.matchPattern"
                [placeholder]="hub.t('fieldMatchPatternPh')"
                (ngModelChange)="hub.save()"
              />
            </div>
          </div>

          <div class="chs-sec-head" style="margin-top: 14px">
            <strong>{{ hub.t('secCmdList') }}</strong>
            <button class="chs-glass-btn" (click)="addEmptyCommand()">{{ hub.t('btnAddCmd') }}</button>
          </div>

          <div class="chs-cmd-list">
            <div
              *ngFor="let c of selectedGroup.commands; let ci = index"
              class="chs-cmd-row"
              draggable="true"
              (dragstart)="dragIdx = ci"
              (dragover)="$event.preventDefault()"
              (drop)="onDropCmd(ci)"
            >
              <span class="chs-drag-handle">⋮⋮</span>
              <input
                class="chs-input chs-w-name"
                [(ngModel)]="c.name"
                [placeholder]="hub.t('fieldBtnName')"
                (ngModelChange)="hub.save()"
              />
              <textarea
                rows="1"
                class="chs-input chs-w-cmd"
                [(ngModel)]="c.command"
                [placeholder]="hub.t('colCmdPlaceholder')"
                (ngModelChange)="hub.save()"
              ></textarea>
              <select class="chs-input chs-w-color" [(ngModel)]="c.color" (ngModelChange)="hub.save()">
                <option *ngFor="let p of colorPresets" [value]="p.value">{{ hub.t(p.labelKey) }}</option>
              </select>
              <label class="chs-inline-check" [title]="hub.t('fieldAutoEnter')">
                <input type="checkbox" [(ngModel)]="c.appendNewline" (ngModelChange)="hub.save()" /> ↵
              </label>
              <label class="chs-inline-check" [title]="hub.t('fieldConfirm')">
                <input type="checkbox" [(ngModel)]="c.confirm" (ngModelChange)="hub.save()" /> !
              </label>
              <button class="chs-mini-btn danger" (click)="hub.deleteCommand(selectedGroup.id, c.id)">{{ hub.t('btnDeleteShort') }}</button>
            </div>
          </div>
        </div>
      </div>

      <div *ngIf="activeTab === 'import'" class="chs-import-panel">
        <div class="chs-card">
          <h5>{{ hub.t('importHeading') }}</h5>
          <p class="chs-desc">{{ hub.t('importDesc') }}</p>

          <div class="chs-import-controls">
            <select class="chs-input" style="width: 260px" [(ngModel)]="importFormat">
              <option value="auto">{{ hub.t('formatAuto') }}</option>
              <option value="xshell">{{ hub.t('formatXshell') }}</option>
              <option value="mobaxterm">{{ hub.t('formatMoba') }}</option>
              <option value="securecrt">{{ hub.t('formatCRT') }}</option>
              <option value="json">{{ hub.t('formatJson') }}</option>
              <option value="csv">{{ hub.t('formatCsv') }}</option>
            </select>

            <label class="chs-glass-btn primary" style="cursor: pointer; margin: 0">
              {{ hub.t('btnPickFile') }}
              <input type="file" hidden (change)="onFileSelected($event)" />
            </label>

            <button class="chs-glass-btn" (click)="loadFromQuickCmds()">
              {{ hub.t('btnReadQuickCmds') }}
            </button>
          </div>

          <div class="chs-paste-area">
            <textarea
              rows="4"
              class="chs-input"
              style="width: 100%"
              [(ngModel)]="pasteText"
              [placeholder]="hub.t('pastePlaceholder')"
            ></textarea>
            <button class="chs-glass-btn" style="margin-top: 8px" (click)="parsePastedText()" [disabled]="!pasteText.trim()">
              {{ hub.t('btnParsePaste') }}
            </button>
          </div>

          <div class="chs-preview-section" *ngIf="previewGroups.length > 0">
            <div class="chs-preview-head">
              <strong>{{ hub.t('previewCount', { count: getSelectedImportCount() }) }}</strong>
              <div class="chs-preview-actions">
                <span>{{ hub.t('importInto') }}</span>
                <select class="chs-input" style="width: 200px" [(ngModel)]="importTargetGroupId">
                  <option value="keep">{{ hub.t('keepOrigGroup') }}</option>
                  <option *ngFor="let g of hub.store.groups" [value]="g.id">
                    {{ hub.t('mergeIntoGroup', { name: g.name }) }}
                  </option>
                </select>
                <button class="chs-glass-btn primary" (click)="confirmImport()" [disabled]="getSelectedImportCount() === 0">
                  {{ hub.t('btnConfirmImport') }}
                </button>
                <button class="chs-glass-btn" (click)="previewGroups = []">{{ hub.t('btnClear') }}</button>
              </div>
            </div>

            <div class="chs-preview-group" *ngFor="let pg of previewGroups">
              <div class="chs-preview-group-title">
                <label class="chs-inline-check">
                  <input type="checkbox" [(ngModel)]="pg.selected" (ngModelChange)="toggleGroupSelect(pg)" />
                  <strong>{{ pg.name }}</strong> ({{ pg.commands.length }})
                </label>
              </div>
              <div class="chs-preview-item" *ngFor="let pc of pg.commands">
                <input type="checkbox" [(ngModel)]="pc.selected" />
                <span class="chs-pv-name">{{ pc.name }}</span>
                <code class="chs-pv-cmd">{{ pc.command }}</code>
                <span class="chs-pv-flag">{{ pc.appendNewline ? hub.t('flagAutoEnter') : hub.t('flagNoEnter') }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="chs-card" style="margin-top: 14px">
          <h5>{{ hub.t('exportHeading') }}</h5>
          <div class="chs-import-controls" style="margin-bottom: 0">
            <button class="chs-glass-btn" (click)="downloadExport('json')">{{ hub.t('btnExportJson') }}</button>
            <button class="chs-glass-btn" (click)="downloadExport('csv')">{{ hub.t('btnExportCsv') }}</button>
          </div>
        </div>
      </div>

      <div *ngIf="activeTab === 'general'" class="chs-general">
        <div class="chs-setting-row">
          <div>
            <strong>{{ hub.t('setLanguage') }}</strong>
            <div class="chs-desc">{{ hub.t('setLanguageDesc') }}</div>
          </div>
          <select
            class="chs-input"
            style="width: 140px"
            [ngModel]="hub.store.language"
            (ngModelChange)="hub.setLanguage($event)"
          >
            <option value="zh">简体中文</option>
            <option value="en">English</option>
          </select>
        </div>

        <div class="chs-setting-row">
          <div>
            <strong>{{ hub.t('setEnabled') }}</strong>
            <div class="chs-desc">{{ hub.t('setEnabledDesc') }}</div>
          </div>
          <input type="checkbox" [(ngModel)]="hub.store.enabled" (ngModelChange)="hub.save()" />
        </div>

        <div class="chs-setting-row">
          <div>
            <strong>{{ hub.t('setShowInputBar') }}</strong>
            <div class="chs-desc">{{ hub.t('setShowInputBarDesc') }}</div>
          </div>
          <input type="checkbox" [(ngModel)]="hub.store.showInputBar" (ngModelChange)="hub.save()" />
        </div>

        <div class="chs-setting-row">
          <div>
            <strong>{{ hub.t('setCompact') }}</strong>
            <div class="chs-desc">{{ hub.t('setCompactDesc') }}</div>
          </div>
          <input type="checkbox" [(ngModel)]="hub.store.compactMode" (ngModelChange)="hub.save()" />
        </div>

        <div class="chs-setting-row">
          <div>
            <strong>{{ hub.t('setAutoSwitch') }}</strong>
            <div class="chs-desc">{{ hub.t('setAutoSwitchDesc') }}</div>
          </div>
          <input type="checkbox" [(ngModel)]="hub.store.autoSwitchGroup" (ngModelChange)="hub.save()" />
        </div>

        <div class="chs-setting-row">
          <div>
            <strong>{{ hub.t('setConfirmBroadcast') }}</strong>
            <div class="chs-desc">{{ hub.t('setConfirmBroadcastDesc') }}</div>
          </div>
          <input type="checkbox" [(ngModel)]="hub.store.confirmOnBroadcast" (ngModelChange)="hub.save()" />
        </div>

        <div class="chs-setting-row">
          <div>
            <strong>{{ hub.t('setLineDelay') }}</strong>
            <div class="chs-desc">{{ hub.t('setLineDelayDesc') }}</div>
          </div>
          <input
            type="number"
            min="0"
            step="50"
            class="chs-input"
            style="width: 100px"
            [(ngModel)]="hub.store.defaultLineDelayMs"
            (ngModelChange)="hub.save()"
          />
        </div>

        <div class="chs-setting-row">
          <div>
            <strong>{{ hub.t('setMaxHistory') }}</strong>
            <div class="chs-desc">{{ hub.t('setMaxHistoryDesc') }}</div>
          </div>
          <div style="display: flex; align-items: center; gap: 8px">
            <input
              type="number"
              min="10"
              max="500"
              step="10"
              class="chs-input"
              style="width: 90px"
              [(ngModel)]="hub.store.maxHistorySize"
              (ngModelChange)="hub.save()"
            />
            <button class="chs-glass-btn danger" (click)="hub.clearHistory()">
              {{ hub.t('btnClearHistory') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .chs-root {
      padding: 4px 0;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
    }
    .chs-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 14px;
    }

    .chs-segmented {
      display: inline-flex;
      padding: 3px;
      border-radius: 10px;
      background: rgba(0, 0, 0, 0.28);
      border: 1px solid rgba(255, 255, 255, 0.12);
      gap: 2px;
    }
    .chs-segmented button {
      border: 1px solid transparent;
      background: transparent;
      color: rgba(255, 255, 255, 0.68);
      padding: 5px 14px;
      border-radius: 7.5px;
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .chs-segmented button:hover { color: rgba(255, 255, 255, 0.92); }
    .chs-segmented button.active {
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.18) 0%, rgba(255, 255, 255, 0.1) 100%);
      border-color: rgba(255, 255, 255, 0.18);
      color: #ffffff;
      font-weight: 600;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.25), 0 1px 4px rgba(0, 0, 0, 0.28);
    }
    .chs-tabs { margin-bottom: 16px; }

    .chs-glass-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 6px 13px;
      border-radius: 9px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.11) 0%, rgba(255, 255, 255, 0.05) 100%);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2);
      color: rgba(255, 255, 255, 0.92);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      transition: transform 0.12s ease, filter 0.12s ease;
    }
    .chs-glass-btn:hover { filter: brightness(1.12); }
    .chs-glass-btn:active { transform: scale(0.96); }
    .chs-glass-btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .chs-glass-btn.primary {
      background: linear-gradient(180deg, #0a84ff 0%, #006ae0 100%);
      border-color: rgba(100, 181, 255, 0.45);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 2px 8px rgba(10, 132, 255, 0.28);
      color: #fff;
      font-weight: 600;
    }
    .chs-glass-btn.danger {
      background: linear-gradient(180deg, rgba(255, 69, 58, 0.26) 0%, rgba(255, 69, 58, 0.12) 100%);
      border-color: rgba(255, 69, 58, 0.45);
      color: #ff7970;
    }

    .chs-input {
      background: rgba(0, 0, 0, 0.32);
      border: 1px solid rgba(255, 255, 255, 0.15);
      border-radius: 9px;
      color: inherit;
      padding: 6px 10px;
      font-size: 12.5px;
      outline: none;
    }
    .chs-input:focus {
      border-color: rgba(10, 132, 255, 0.7);
      box-shadow: 0 0 0 2.5px rgba(10, 132, 255, 0.2);
    }

    .chs-manage-grid { display: flex; gap: 16px; align-items: flex-start; }
    .chs-col-left { width: 245px; flex-shrink: 0; }
    .chs-col-right { flex: 1; min-width: 0; }
    .chs-sec-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }

    .chs-group-card {
      padding: 9px 11px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(255, 255, 255, 0.04);
      border-radius: 11px;
      margin-bottom: 7px;
      cursor: pointer;
      transition: all 0.14s ease;
    }
    .chs-group-card.active {
      border-color: rgba(10, 132, 255, 0.55);
      background: rgba(10, 132, 255, 0.18);
      box-shadow: inset 0 1px 0 rgba(147, 197, 253, 0.28);
    }
    .chs-group-card-top { display: flex; justify-content: space-between; align-items: center; gap: 4px; }
    .chs-group-name { font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .chs-match-hint { font-size: 11px; opacity: 0.65; margin-top: 3px; font-family: ui-monospace, monospace; }

    .chs-mini-ops { display: flex; gap: 3px; }
    .chs-mini-btn {
      border: 1px solid rgba(255, 255, 255, 0.15);
      background: rgba(255, 255, 255, 0.08);
      color: inherit;
      padding: 2px 7px;
      border-radius: 6px;
      font-size: 11px;
      cursor: pointer;
    }
    .chs-mini-btn.danger { color: #ff6961; }
    .chs-mini-btn:disabled { opacity: 0.35; cursor: not-allowed; }

    .chs-group-meta { display: flex; gap: 10px; }
    .chs-field { display: flex; flex-direction: column; gap: 5px; }
    .chs-field label { font-size: 11.5px; opacity: 0.72; margin: 0; }
    .flex-1 { flex: 1; }

    .chs-cmd-list { display: flex; flex-direction: column; gap: 7px; }
    .chs-cmd-row {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 7px 9px;
      border: 1px solid rgba(255, 255, 255, 0.11);
      border-radius: 11px;
      background: rgba(255, 255, 255, 0.035);
    }
    .chs-drag-handle { cursor: grab; opacity: 0.48; padding: 0 3px; }
    .chs-w-name { width: 120px; flex-shrink: 0; }
    .chs-w-cmd { flex: 1; font-family: "SF Mono", ui-monospace, monospace; }
    .chs-w-color { width: 84px; flex-shrink: 0; }
    .chs-inline-check { display: inline-flex; align-items: center; gap: 4px; margin: 0; font-size: 12px; white-space: nowrap; cursor: pointer; }

    .chs-card {
      padding: 16px;
      border: 1px solid rgba(255, 255, 255, 0.13);
      border-radius: 14px;
      background: rgba(255, 255, 255, 0.035);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
    }
    .chs-desc { font-size: 12px; opacity: 0.7; margin-bottom: 10px; }
    .chs-import-controls { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 12px; }

    .chs-preview-section {
      margin-top: 14px;
      border-top: 1px solid rgba(255, 255, 255, 0.1);
      padding-top: 12px;
    }
    .chs-preview-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
    .chs-preview-actions { display: flex; align-items: center; gap: 8px; }
    .chs-preview-group {
      border: 1px solid rgba(255, 255, 255, 0.11);
      border-radius: 11px;
      margin-bottom: 8px;
      overflow: hidden;
    }
    .chs-preview-group-title {
      padding: 7px 11px;
      background: rgba(255, 255, 255, 0.05);
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .chs-preview-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 6px 11px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.05);
      font-size: 12px;
    }
    .chs-pv-name { width: 140px; font-weight: 500; flex-shrink: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .chs-pv-cmd { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.85; font-family: "SF Mono", ui-monospace, monospace; }
    .chs-pv-flag { font-size: 11px; opacity: 0.6; flex-shrink: 0; }

    .chs-general { display: flex; flex-direction: column; gap: 10px; max-width: 720px; }
    .chs-setting-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      padding: 12px 14px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.035);
    }
  `],
})
export class CommandHubSettingsTabComponent implements OnInit, OnDestroy {
  activeTab: 'manage' | 'import' | 'general' = 'manage'
  colorPresets = COLOR_PRESETS
  selectedGroup: CommandGroup
  dragIdx: number | null = null

  importFormat: ImportFormat = 'auto'
  pasteText = ''
  previewGroups: ImportedGroup[] = []
  importTargetGroupId: string | 'keep' = 'keep'
  private sub = new Subscription()

  constructor(
    public hub: CommandHubService,
    private notifications: NotificationsService,
    private cdr: ChangeDetectorRef,
  ) {
    this.selectedGroup = this.hub.activeGroup
  }

  ngOnInit(): void {
    this.sub.add(
      this.hub.stateChanged$.subscribe(() => {
        if (!this.hub.store.groups.some(g => g.id === this.selectedGroup?.id)) {
          this.selectedGroup = this.hub.activeGroup
        }
        this.cdr.detectChanges()
      }),
    )
  }

  ngOnDestroy(): void {
    this.sub.unsubscribe()
  }

  selectGroup(g: CommandGroup): void {
    this.selectedGroup = g
  }

  addNewGroup(): void {
    const g = this.hub.addGroup(`${this.hub.t('newGroupDefault')} ${this.hub.store.groups.length + 1}`)
    this.selectedGroup = g
  }

  removeGroup(g: CommandGroup): void {
    this.hub.deleteGroup(g.id)
    this.selectedGroup = this.hub.activeGroup
  }

  addEmptyCommand(): void {
    this.hub.upsertCommand(this.selectedGroup.id, {
      name: 'cmd',
      command: '',
      appendNewline: true,
      confirm: false,
      color: '',
    })
  }

  onDropCmd(toIdx: number): void {
    if (this.dragIdx !== null && this.dragIdx !== toIdx) {
      this.hub.reorderCommands(this.selectedGroup.id, this.dragIdx, toIdx)
    }
    this.dragIdx = null
  }

  async onFileSelected(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return

    try {
      const buffer = await file.arrayBuffer()
      const text = decodeFileBuffer(buffer)
      this.previewGroups = parseImportContent(text, this.importFormat, file.name)
      if (this.previewGroups.length === 0) {
        this.notifications.error(this.hub.t('noticeParseEmpty'))
      } else {
        this.notifications.info(this.hub.t('noticeParseOk', { count: this.getSelectedImportCount() }))
      }
    } catch (err: any) {
      this.notifications.error(this.hub.t('noticeParseFail', { msg: err?.message || String(err) }))
    } finally {
      input.value = ''
      this.cdr.detectChanges()
    }
  }

  parsePastedText(): void {
    try {
      this.previewGroups = parseImportContent(this.pasteText, this.importFormat, 'Imported')
      if (this.previewGroups.length === 0) {
        this.notifications.error(this.hub.t('noticeParseEmpty'))
      } else {
        this.notifications.info(this.hub.t('noticeParseOk', { count: this.getSelectedImportCount() }))
      }
    } catch (err: any) {
      this.notifications.error(this.hub.t('noticeParseFail', { msg: err?.message || String(err) }))
    }
    this.cdr.detectChanges()
  }

  loadFromQuickCmds(): void {
    this.previewGroups = parseQuickCmdsFromConfig(this.hub.config.store)
    if (this.previewGroups.length === 0) {
      this.notifications.notice(this.hub.t('noticeNoQuickCmds'))
    } else {
      this.notifications.info(this.hub.t('noticeLoadedQuickCmds', { count: this.getSelectedImportCount() }))
    }
    this.cdr.detectChanges()
  }

  toggleGroupSelect(pg: ImportedGroup): void {
    const checked = Boolean(pg.selected)
    pg.commands.forEach(c => (c.selected = checked))
  }

  getSelectedImportCount(): number {
    return this.previewGroups.reduce(
      (sum, g) => sum + g.commands.filter(c => c.selected !== false).length,
      0,
    )
  }

  confirmImport(): void {
    const count = this.hub.importGroups(this.previewGroups, this.importTargetGroupId)
    this.notifications.info(this.hub.t('noticeImportOk', { count }))
    this.previewGroups = []
    this.pasteText = ''
    this.selectedGroup = this.hub.activeGroup
    this.cdr.detectChanges()
  }

  downloadExport(type: 'json' | 'csv'): void {
    const content =
      type === 'json' ? exportToJson(this.hub.store.groups) : exportToCsv(this.hub.store.groups)
    const mime = type === 'json' ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8'
    const blob = new Blob([content], { type: mime })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `tabby-command-hub-backup.${type}`
    a.click()
    URL.revokeObjectURL(url)
  }
}

@Injectable()
export class CommandHubSettingsTabProvider extends SettingsTabProvider {
  id = 'command-hub'
  icon = 'terminal'
  title = 'Command Hub'

  getComponentType(): any {
    return CommandHubSettingsTabComponent
  }
}
