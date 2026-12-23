import { ChangeDetectorRef, Component, Injectable, OnDestroy, OnInit } from '@angular/core'
import { Subscription } from 'rxjs'
import { NotificationsService } from 'tabby-core'
import { SettingsTabProvider } from 'tabby-settings'
import { COLOR_PRESETS, CommandGroup, CommandItem, ImportFormat, ImportedGroup } from '../models'
import {
  exportToCsv,
  exportToJson,
  parseImportBufferAsync,
  parseImportContent,
  parseQuickCmdsFromConfig,
} from '../parsers'
import { CommandHubService } from '../services/commandHub.service'

type SettingsSection = 'manage' | 'display' | 'execution' | 'import'

@Component({
  selector: 'tabby-command-hub-settings',
  template: `
    <div
      class="chs-root"
      (keydown)="onUiKeydown($event)"
      (keyup)="onUiKeyup($event)"
      (focusin)="onUiFocusIn($event)"
      (focusout)="onUiFocusOut($event)"
    >
      <div class="chs-header">
        <div class="chs-title-wrap">
          <h3 class="chs-title">Command Hub</h3>
          <span class="chs-subtitle">{{ hub.store.groups.length }} · {{ totalCommandCount }}</span>
        </div>
        <div class="chs-seg">
          <button type="button" [class.active]="hub.store.language === 'zh'" (click)="hub.setLanguage('zh')">中文</button>
          <button type="button" [class.active]="hub.store.language === 'en'" (click)="hub.setLanguage('en')">English</button>
        </div>
      </div>

      <div class="chs-shell">
        <nav class="chs-nav">
          <button type="button" class="chs-nav-btn" [class.active]="section === 'manage'" (click)="section = 'manage'">
            <span>{{ hub.t('tabManage') }}</span>
            <span class="chs-nav-badge">{{ totalCommandCount }}</span>
          </button>
          <button type="button" class="chs-nav-btn" [class.active]="section === 'display'" (click)="section = 'display'">
            <span>{{ hub.t('navDisplay') }}</span>
          </button>
          <button type="button" class="chs-nav-btn" [class.active]="section === 'execution'" (click)="section = 'execution'">
            <span>{{ hub.t('navExecution') }}</span>
          </button>
          <button type="button" class="chs-nav-btn" [class.active]="section === 'import'" (click)="section = 'import'">
            <span>{{ hub.t('tabImport') }}</span>
          </button>
        </nav>

        <div class="chs-workspace">
          <ng-container *ngIf="section === 'manage'">
            <div class="chs-card chs-group-strip-card">
              <div class="chs-group-pills">
                <button
                  type="button"
                  *ngFor="let g of hub.store.groups"
                  class="chs-group-pill"
                  [class.active]="selectedGroup?.id === g.id"
                  (click)="selectGroup(g)"
                >
                  <span>{{ g.name }}</span>
                  <span class="chs-pill-count">{{ g.commands.length }}</span>
                </button>
                <button type="button" class="chs-group-pill chs-group-add" (click)="addNewGroup()">
                  {{ hub.t('btnNew') }}
                </button>
              </div>
            </div>

            <ng-container *ngIf="selectedGroup">
              <div class="chs-card">
                <div class="chs-card-head">
                  <span class="chs-card-title">{{ hub.t('secGroupSettings') }}</span>
                  <div class="chs-inline-actions">
                    <button
                      type="button"
                      class="chs-btn chs-btn-sm"
                      [disabled]="selectedGroupIndex <= 0"
                      (click)="moveSelectedGroup(-1)"
                    >← {{ hub.t('btnMoveLeft') }}</button>
                    <button
                      type="button"
                      class="chs-btn chs-btn-sm"
                      [disabled]="selectedGroupIndex < 0 || selectedGroupIndex >= hub.store.groups.length - 1"
                      (click)="moveSelectedGroup(1)"
                    >{{ hub.t('btnMoveRight') }} →</button>
                    <button
                      type="button"
                      class="chs-btn chs-btn-sm chs-btn-danger-ghost"
                      [disabled]="hub.store.groups.length <= 1"
                      (click)="removeGroup(selectedGroup)"
                    >{{ hub.t('btnDeleteGroup') }}</button>
                  </div>
                </div>

                <div class="chs-grid-2">
                  <div class="chs-field">
                    <label>{{ hub.t('fieldGroupName') }}</label>
                    <input class="chs-input" [(ngModel)]="selectedGroup.name" (ngModelChange)="hub.save()" />
                  </div>
                  <div class="chs-field">
                    <label>{{ hub.t('fieldMatchPattern') }}</label>
                    <input
                      class="chs-input chs-mono"
                      [(ngModel)]="selectedGroup.matchPattern"
                      [placeholder]="hub.t('fieldMatchPatternPh')"
                      (ngModelChange)="hub.save()"
                    />
                  </div>
                </div>
              </div>

              <div class="chs-card">
                <div class="chs-card-head">
                  <span class="chs-card-title">{{ hub.t('secCmdList') }}</span>
                  <button type="button" class="chs-btn chs-btn-primary" (click)="addEmptyCommand()">
                    {{ hub.t('btnAddCmd') }}
                  </button>
                </div>

                <div *ngIf="selectedGroup.commands.length === 0" class="chs-empty">
                  {{ hub.t('emptyCommandsHint') }}
                </div>

                <div class="chs-cmd-list" *ngIf="selectedGroup.commands.length > 0">
                  <div
                    *ngFor="let c of selectedGroup.commands; let ci = index"
                    class="chs-cmd-card"
                    [class.drag-over]="dragOverIdx === ci && dragIdx !== null && dragIdx !== ci"
                    draggable="true"
                    (dragstart)="onDragStartCmd(ci)"
                    (dragover)="onDragOverCmd($event, ci)"
                    (dragleave)="onDragLeaveCmd(ci)"
                    (drop)="onDropCmd(ci)"
                    (dragend)="onDragEndCmd()"
                  >
                    <div class="chs-cmd-top">
                      <span class="chs-drag-handle" title="Drag">⋮⋮</span>
                      <input
                        class="chs-input chs-cmd-name"
                        [(ngModel)]="c.name"
                        [placeholder]="hub.t('fieldBtnName')"
                        (ngModelChange)="hub.save()"
                      />

                      <div class="chs-swatches">
                        <button
                          type="button"
                          *ngFor="let p of colorPresets"
                          class="chs-swatch"
                          [class.active]="(c.color || '') === p.value"
                          [style.background]="p.value || '#525c70'"
                          [title]="hub.t(p.labelKey)"
                          (click)="setCommandColor(c, p.value)"
                        ></button>
                      </div>

                      <div class="chs-cmd-flags">
                        <button
                          type="button"
                          class="chs-flag-pill"
                          [class.active]="c.appendNewline"
                          [title]="hub.t('fieldAutoEnter')"
                          (click)="toggleCommandFlag(c, 'appendNewline')"
                        >↵ {{ hub.t('pillAutoEnter') }}</button>

                        <button
                          type="button"
                          class="chs-flag-pill warn"
                          [class.active]="c.confirm"
                          [title]="hub.t('fieldConfirm')"
                          (click)="toggleCommandFlag(c, 'confirm')"
                        >! {{ hub.t('pillConfirm') }}</button>

                        <div class="chs-delay-chip" [title]="hub.t('fieldLineDelay')">
                          <input
                            type="number"
                            min="0"
                            step="50"
                            class="chs-delay-input"
                            [ngModel]="c.lineDelayMs ?? hub.store.defaultLineDelayMs"
                            (ngModelChange)="setCommandDelay(c, $event)"
                          />
                          <span>{{ hub.t('pillDelayUnit') }}</span>
                        </div>
                      </div>

                      <div class="chs-cmd-ops">
                        <button
                          type="button"
                          class="chs-icon-btn"
                          [title]="hub.t('btnDuplicateShort')"
                          (click)="hub.duplicateCommand(selectedGroup.id, c.id)"
                        >⧉</button>
                        <button
                          type="button"
                          class="chs-icon-btn danger"
                          [title]="hub.t('btnDeleteShort')"
                          (click)="hub.deleteCommand(selectedGroup.id, c.id)"
                        >✕</button>
                      </div>
                    </div>

                    <textarea
                      rows="2"
                      class="chs-input chs-mono chs-cmd-textarea"
                      [(ngModel)]="c.command"
                      [placeholder]="hub.t('colCmdPlaceholder')"
                      (ngModelChange)="hub.save()"
                      spellcheck="false"
                    ></textarea>
                  </div>
                </div>
              </div>
            </ng-container>
          </ng-container>

          <ng-container *ngIf="section === 'display'">
            <div class="chs-card">
              <div class="chs-setting-item">
                <div>
                  <div class="chs-setting-title">{{ hub.t('setEnabled') }}</div>
                  <div class="chs-desc">{{ hub.t('setEnabledDesc') }}</div>
                </div>
                <button
                  type="button"
                  class="chs-switch"
                  [class.on]="hub.store.enabled"
                  (click)="hub.store.enabled = !hub.store.enabled; hub.save()"
                ><span class="chs-switch-knob"></span></button>
              </div>

              <div class="chs-setting-item">
                <div>
                  <div class="chs-setting-title">{{ hub.t('setShowInputBar') }}</div>
                  <div class="chs-desc">{{ hub.t('setShowInputBarDesc') }}</div>
                </div>
                <button
                  type="button"
                  class="chs-switch"
                  [class.on]="hub.store.showInputBar"
                  (click)="hub.store.showInputBar = !hub.store.showInputBar; hub.save()"
                ><span class="chs-switch-knob"></span></button>
              </div>

              <div class="chs-setting-item last">
                <div>
                  <div class="chs-setting-title">{{ hub.t('setCompact') }}</div>
                  <div class="chs-desc">{{ hub.t('setCompactDesc') }}</div>
                </div>
                <button
                  type="button"
                  class="chs-switch"
                  [class.on]="hub.store.compactMode"
                  (click)="hub.store.compactMode = !hub.store.compactMode; hub.save()"
                ><span class="chs-switch-knob"></span></button>
              </div>
            </div>

            <div class="chs-card">
              <div class="chs-setting-item last">
                <div>
                  <div class="chs-setting-title">{{ hub.t('setMaxHistory') }}</div>
                  <div class="chs-desc">{{ hub.t('setMaxHistoryDesc') }}</div>
                </div>
                <div class="chs-control-group">
                  <div class="chs-quick-pills">
                    <button
                      type="button"
                      *ngFor="let n of [50, 100, 200, 500]"
                      class="chs-quick-pill"
                      [class.active]="hub.store.maxHistorySize === n"
                      (click)="hub.store.maxHistorySize = n; hub.save()"
                    >{{ n }}</button>
                  </div>
                  <input
                    type="number"
                    min="10"
                    max="500"
                    step="10"
                    class="chs-input chs-num-input"
                    [(ngModel)]="hub.store.maxHistorySize"
                    (ngModelChange)="hub.save()"
                  />
                  <button type="button" class="chs-btn chs-btn-danger-ghost" (click)="hub.clearHistory()">
                    {{ hub.t('btnClearHistory') }}
                  </button>
                </div>
              </div>
            </div>
          </ng-container>

          <ng-container *ngIf="section === 'execution'">
            <div class="chs-card">
              <div class="chs-setting-item">
                <div>
                  <div class="chs-setting-title">{{ hub.t('setAutoSwitch') }}</div>
                  <div class="chs-desc">{{ hub.t('setAutoSwitchDesc') }}</div>
                </div>
                <button
                  type="button"
                  class="chs-switch"
                  [class.on]="hub.store.autoSwitchGroup"
                  (click)="hub.store.autoSwitchGroup = !hub.store.autoSwitchGroup; hub.save()"
                ><span class="chs-switch-knob"></span></button>
              </div>

              <div class="chs-setting-item last">
                <div>
                  <div class="chs-setting-title">{{ hub.t('setConfirmBroadcast') }}</div>
                  <div class="chs-desc">{{ hub.t('setConfirmBroadcastDesc') }}</div>
                </div>
                <button
                  type="button"
                  class="chs-switch"
                  [class.on]="hub.store.confirmOnBroadcast"
                  (click)="hub.store.confirmOnBroadcast = !hub.store.confirmOnBroadcast; hub.save()"
                ><span class="chs-switch-knob"></span></button>
              </div>
            </div>

            <div class="chs-card">
              <div class="chs-setting-item last">
                <div>
                  <div class="chs-setting-title">{{ hub.t('setLineDelay') }}</div>
                  <div class="chs-desc">{{ hub.t('setLineDelayDesc') }}</div>
                </div>
                <div class="chs-control-group">
                  <div class="chs-quick-pills">
                    <button
                      type="button"
                      *ngFor="let ms of [0, 50, 120, 300]"
                      class="chs-quick-pill"
                      [class.active]="hub.store.defaultLineDelayMs === ms"
                      (click)="hub.store.defaultLineDelayMs = ms; hub.save()"
                    >{{ ms }}ms</button>
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="50"
                    class="chs-input chs-num-input"
                    [(ngModel)]="hub.store.defaultLineDelayMs"
                    (ngModelChange)="hub.save()"
                  />
                </div>
              </div>
            </div>
          </ng-container>

          <ng-container *ngIf="section === 'import'">
            <div class="chs-card">
              <div class="chs-card-head">
                <div>
                  <div class="chs-card-title">{{ hub.t('importHeading') }}</div>
                  <div class="chs-desc" style="margin-top: 3px">{{ hub.t('importDesc') }}</div>
                </div>
              </div>

              <div class="chs-field" style="margin-bottom: 12px">
                <label>{{ hub.t('importFormatLabel') }}</label>
                <div class="chs-seg chs-seg-wrap">
                  <button type="button" [class.active]="importFormat === 'auto'" (click)="importFormat = 'auto'">{{ hub.t('formatAuto') }}</button>
                  <button type="button" [class.active]="importFormat === 'xshell'" (click)="importFormat = 'xshell'">{{ hub.t('formatXshell') }}</button>
                  <button type="button" [class.active]="importFormat === 'mobaxterm'" (click)="importFormat = 'mobaxterm'">{{ hub.t('formatMoba') }}</button>
                  <button type="button" [class.active]="importFormat === 'securecrt'" (click)="importFormat = 'securecrt'">{{ hub.t('formatCRT') }}</button>
                  <button type="button" [class.active]="importFormat === 'json'" (click)="importFormat = 'json'">{{ hub.t('formatJson') }}</button>
                  <button type="button" [class.active]="importFormat === 'csv'" (click)="importFormat = 'csv'">{{ hub.t('formatCsv') }}</button>
                </div>
              </div>

              <div class="chs-import-actions">
                <label class="chs-btn chs-btn-primary" style="cursor: pointer; margin: 0">
                  {{ hub.t('btnPickFile') }}
                  <input type="file" multiple hidden (change)="onFileSelected($event)" />
                </label>
                <button type="button" class="chs-btn" (click)="loadFromQuickCmds()">
                  {{ hub.t('btnReadQuickCmds') }}
                </button>
              </div>

              <div class="chs-paste-box">
                <textarea
                  rows="4"
                  class="chs-input chs-mono"
                  style="width: 100%; box-sizing: border-box"
                  [(ngModel)]="pasteText"
                  [placeholder]="hub.t('pastePlaceholder')"
                  spellcheck="false"
                ></textarea>
                <button
                  type="button"
                  class="chs-btn"
                  style="margin-top: 8px"
                  (click)="parsePastedText()"
                  [disabled]="!pasteText.trim()"
                >{{ hub.t('btnParsePaste') }}</button>
              </div>

              <div class="chs-preview-section" *ngIf="previewGroups.length > 0">
                <div class="chs-preview-head">
                  <strong>{{ hub.t('previewCount', { count: getSelectedImportCount() }) }}</strong>
                  <div class="chs-preview-actions">
                    <span class="chs-muted">{{ hub.t('importInto') }}</span>
                    <select class="chs-input" style="width: 190px" [(ngModel)]="importTargetGroupId">
                      <option value="keep">{{ hub.t('keepOrigGroup') }}</option>
                      <option *ngFor="let g of hub.store.groups" [value]="g.id">
                        {{ hub.t('mergeIntoGroup', { name: g.name }) }}
                      </option>
                    </select>
                    <button
                      type="button"
                      class="chs-btn chs-btn-primary"
                      (click)="confirmImport()"
                      [disabled]="getSelectedImportCount() === 0"
                    >{{ hub.t('btnConfirmImport') }}</button>
                    <button type="button" class="chs-btn" (click)="previewGroups = []">{{ hub.t('btnClear') }}</button>
                  </div>
                </div>

                <div class="chs-preview-group" *ngFor="let pg of previewGroups">
                  <div class="chs-preview-group-title">
                    <label class="chs-inline-check">
                      <input type="checkbox" [(ngModel)]="pg.selected" (ngModelChange)="toggleGroupSelect(pg)" />
                      <strong>{{ pg.name }}</strong>
                      <span class="chs-muted">({{ pg.commands.length }})</span>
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

            <div class="chs-card">
              <div class="chs-card-head" style="margin-bottom: 10px">
                <span class="chs-card-title">{{ hub.t('exportHeading') }}</span>
              </div>
              <div class="chs-import-actions" style="margin-bottom: 0">
                <button type="button" class="chs-btn" (click)="downloadExport('json')">{{ hub.t('btnExportJson') }}</button>
                <button type="button" class="chs-btn" (click)="downloadExport('csv')">{{ hub.t('btnExportCsv') }}</button>
              </div>
            </div>
          </ng-container>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .chs-root {
      --ch-blue: #345c88;
      --ch-blue-hover: #3e6a9b;
      --ch-blue-border: #4672a3;
      --ch-blue-border-hover: #5382b5;
      --ch-blue-seg: #2e5178;
      --ch-blue-text: #eef4fb;
      --ch-blue-soft-fg: #7eaee0;
      --ch-blue-soft-bg: rgba(74, 120, 171, 0.16);
      --ch-blue-soft-border: rgba(96, 145, 200, 0.45);
      --ch-blue-focus: #4d7bb0;
      --ch-blue-ring: rgba(77, 123, 176, 0.24);
      padding: 4px 0 24px;
      color: var(--theme-fg, #e6edf3);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
    }

    .chs-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 14px;
      margin-bottom: 16px;
      border-bottom: 1px solid var(--bs-border-color, #2a303c);
    }
    .chs-title-wrap {
      display: flex;
      align-items: baseline;
      gap: 10px;
    }
    .chs-title {
      margin: 0;
      font-size: 18px;
      font-weight: 600;
      letter-spacing: -0.01em;
    }
    .chs-subtitle {
      font-size: 11.5px;
      color: #8b95a5;
      background: #20252f;
      border: 1px solid #2e3543;
      border-radius: 999px;
      padding: 1px 8px;
    }

    .chs-shell {
      display: flex;
      gap: 18px;
      align-items: flex-start;
    }

    .chs-nav {
      width: 174px;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
      position: sticky;
      top: 0;
    }
    .chs-nav-btn {
      border: 1px solid transparent;
      background: transparent;
      color: #9aa4b2;
      text-align: left;
      padding: 9px 12px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      display: flex;
      justify-content: space-between;
      align-items: center;
      transition: background 0.14s ease, color 0.14s ease;
    }
    .chs-nav-btn:hover {
      background: #20252f;
      color: #f0f4f8;
    }
    .chs-nav-btn.active {
      background: var(--ch-blue-seg);
      color: var(--ch-blue-text);
      font-weight: 600;
    }
    .chs-nav-badge {
      font-size: 11px;
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.12);
      color: inherit;
    }

    .chs-workspace {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .chs-card {
      padding: 15px 16px;
      border: 1px solid var(--bs-border-color, #2a303c);
      border-radius: 10px;
      background: var(--theme-bg-more, #1a1e26);
    }
    .chs-group-strip-card {
      padding: 10px 12px;
    }
    .chs-card-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 12px;
    }
    .chs-card-title {
      font-size: 13px;
      font-weight: 600;
      color: #f0f4f8;
    }

    .chs-group-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }
    .chs-group-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 11px;
      border-radius: 7px;
      border: 1px solid #2f3644;
      background: #222731;
      color: #c9d1d9;
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
    }
    .chs-group-pill:hover {
      background: #2a303e;
      color: #ffffff;
    }
    .chs-group-pill.active {
      background: var(--ch-blue);
      border-color: var(--ch-blue-border);
      color: var(--ch-blue-text);
      font-weight: 600;
    }
    .chs-pill-count {
      font-size: 11px;
      opacity: 0.75;
    }
    .chs-group-add {
      border-style: dashed;
      border-color: var(--ch-blue-soft-border);
      background: transparent;
      color: var(--ch-blue-soft-fg);
    }
    .chs-group-add:hover {
      background: var(--ch-blue-soft-bg);
      border-color: var(--ch-blue-soft-fg);
      color: #a3c8ee;
    }

    .chs-seg {
      display: inline-flex;
      padding: 3px;
      border-radius: 8px;
      background: #11141a;
      border: 1px solid #2b313f;
      gap: 2px;
    }
    .chs-seg-wrap {
      flex-wrap: wrap;
    }
    .chs-seg button {
      border: none;
      background: transparent;
      color: #8c96a6;
      padding: 5px 12px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.12s ease, color 0.12s ease;
    }
    .chs-seg button:hover { color: #f0f4f8; }
    .chs-seg button.active {
      background: var(--ch-blue-seg);
      color: var(--ch-blue-text);
      font-weight: 600;
    }

    .chs-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      padding: 6px 12px;
      border-radius: 7px;
      border: 1px solid #343c4c;
      background: #232833;
      color: #e6edf3;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.12s ease, border-color 0.12s ease;
    }
    .chs-btn:hover { background: #2c3342; border-color: #454f63; }
    .chs-btn:disabled { opacity: 0.38; cursor: not-allowed; }
    .chs-btn-sm { padding: 4px 9px; font-size: 11.5px; }
    .chs-btn-primary {
      background: var(--ch-blue);
      border-color: var(--ch-blue-border);
      color: var(--ch-blue-text);
      font-weight: 600;
    }
    .chs-btn-primary:hover { background: var(--ch-blue-hover); border-color: var(--ch-blue-border-hover); }
    .chs-btn-danger-ghost {
      background: transparent;
      border-color: rgba(239, 68, 68, 0.38);
      color: #f87171;
    }
    .chs-btn-danger-ghost:hover {
      background: rgba(239, 68, 68, 0.14);
      border-color: #ef4444;
      color: #fca5a5;
    }

    .chs-inline-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .chs-grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }
    .chs-field {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .chs-field label {
      font-size: 11.5px;
      color: #8b95a5;
      margin: 0;
    }

    .chs-input {
      background: #101319;
      border: 1px solid #2e3543;
      border-radius: 7px;
      color: #f0f4f8;
      padding: 6px 10px;
      font-size: 12.5px;
      outline: none;
      color-scheme: dark;
      transition: border-color 0.12s ease, box-shadow 0.12s ease;
    }
    .chs-input:focus {
      border-color: var(--ch-blue-focus);
      box-shadow: 0 0 0 2px var(--ch-blue-ring);
    }
    .chs-mono {
      font-family: "SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    .chs-empty {
      padding: 20px 12px;
      text-align: center;
      font-size: 12px;
      color: #7d8798;
      border: 1px dashed #2e3543;
      border-radius: 8px;
    }

    .chs-cmd-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .chs-cmd-card {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px 11px;
      border: 1px solid #2b313f;
      border-radius: 8px;
      background: #151820;
      transition: border-color 0.12s ease;
    }
    .chs-cmd-card.drag-over {
      border-color: var(--ch-blue-focus);
    }
    .chs-cmd-top {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .chs-drag-handle {
      cursor: grab;
      color: #6b7688;
      padding: 0 2px;
      user-select: none;
    }
    .chs-cmd-name {
      width: 148px;
      flex-shrink: 0;
      font-weight: 500;
    }

    .chs-swatches {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 7px;
      border-radius: 7px;
      background: #101319;
      border: 1px solid #282f3c;
    }
    .chs-swatch {
      width: 13px;
      height: 13px;
      border-radius: 50%;
      border: none;
      cursor: pointer;
      padding: 0;
      opacity: 0.72;
      transition: transform 0.1s ease, opacity 0.1s ease;
    }
    .chs-swatch:hover { opacity: 1; transform: scale(1.1); }
    .chs-swatch.active {
      opacity: 1;
      outline: 2px solid #ffffff;
      outline-offset: 1px;
    }

    .chs-cmd-flags {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .chs-flag-pill {
      border: 1px solid #2f3644;
      background: #1d222c;
      color: #8c96a6;
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.12s ease;
    }
    .chs-flag-pill:hover { color: #e6edf3; border-color: #444e62; }
    .chs-flag-pill.active {
      background: var(--ch-blue-soft-bg);
      border-color: var(--ch-blue-soft-border);
      color: var(--ch-blue-soft-fg);
    }
    .chs-flag-pill.warn.active {
      background: rgba(239, 68, 68, 0.16);
      border-color: rgba(239, 68, 68, 0.5);
      color: #f87171;
    }

    .chs-delay-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      border-radius: 6px;
      background: #101319;
      border: 1px solid #2c3340;
      font-size: 11px;
      color: #8b95a5;
    }
    .chs-delay-input {
      width: 48px;
      border: none;
      background: transparent;
      color: #f0f4f8;
      font-size: 11.5px;
      outline: none;
      text-align: right;
    }

    .chs-cmd-ops {
      margin-left: auto;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .chs-icon-btn {
      width: 26px;
      height: 26px;
      border-radius: 6px;
      border: 1px solid #2e3543;
      background: #1e232d;
      color: #a0aab8;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
    }
    .chs-icon-btn:hover { background: #2a303e; color: #ffffff; }
    .chs-icon-btn.danger:hover {
      background: rgba(239, 68, 68, 0.18);
      border-color: rgba(239, 68, 68, 0.5);
      color: #f87171;
    }

    .chs-cmd-textarea {
      width: 100%;
      box-sizing: border-box;
      resize: vertical;
      line-height: 1.45;
      font-size: 12px;
    }

    .chs-setting-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      padding: 12px 0;
      border-bottom: 1px solid #262c38;
    }
    .chs-setting-item:first-child { padding-top: 2px; }
    .chs-setting-item.last { border-bottom: none; padding-bottom: 2px; }
    .chs-setting-title {
      font-size: 13px;
      font-weight: 500;
      color: #f0f4f8;
    }
    .chs-desc {
      font-size: 11.5px;
      color: #8b95a5;
      margin-top: 2px;
    }
    .chs-muted { color: #8b95a5; font-size: 12px; }

    .chs-switch {
      position: relative;
      width: 40px;
      height: 22px;
      border-radius: 999px;
      border: 1px solid #353d4e;
      background: #252b36;
      padding: 0;
      cursor: pointer;
      flex-shrink: 0;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .chs-switch.on {
      background: var(--ch-blue);
      border-color: var(--ch-blue-border);
    }
    .chs-switch-knob {
      position: absolute;
      top: 2px;
      left: 2px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: #ffffff;
      transition: transform 0.15s ease;
    }
    .chs-switch.on .chs-switch-knob {
      transform: translateX(18px);
    }

    .chs-control-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .chs-quick-pills {
      display: inline-flex;
      gap: 4px;
    }
    .chs-quick-pill {
      border: 1px solid #2f3644;
      background: #14171e;
      color: #9aa4b2;
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 11.5px;
      cursor: pointer;
      transition: all 0.12s ease;
    }
    .chs-quick-pill:hover { color: #f0f4f8; border-color: #465066; }
    .chs-quick-pill.active {
      background: var(--ch-blue-seg);
      border-color: var(--ch-blue-border);
      color: var(--ch-blue-text);
      font-weight: 600;
    }
    .chs-num-input {
      width: 78px;
      text-align: center;
    }

    .chs-import-actions {
      display: flex;
      gap: 8px;
      align-items: center;
      flex-wrap: wrap;
      margin-bottom: 12px;
    }
    .chs-paste-box {
      margin-top: 4px;
    }
    .chs-preview-section {
      margin-top: 14px;
      border-top: 1px solid #29303d;
      padding-top: 12px;
    }
    .chs-preview-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 10px;
    }
    .chs-preview-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .chs-preview-group {
      border: 1px solid #2c3340;
      border-radius: 8px;
      margin-bottom: 8px;
      overflow: hidden;
      background: #14171e;
    }
    .chs-preview-group-title {
      padding: 7px 11px;
      background: #1b2029;
      border-bottom: 1px solid #29303d;
    }
    .chs-inline-check {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin: 0;
      font-size: 12px;
      cursor: pointer;
    }
    .chs-preview-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 6px 11px;
      border-bottom: 1px solid #222732;
      font-size: 12px;
    }
    .chs-preview-item:last-child { border-bottom: none; }
    .chs-pv-name { width: 136px; font-weight: 500; flex-shrink: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .chs-pv-cmd { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #9ec5fe; font-family: "SF Mono", ui-monospace, monospace; }
    .chs-pv-flag { font-size: 11px; color: #8b95a5; flex-shrink: 0; }
  `],
})
export class CommandHubSettingsTabComponent implements OnInit, OnDestroy {
  section: SettingsSection = 'manage'
  colorPresets = COLOR_PRESETS
  selectedGroup: CommandGroup
  dragIdx: number | null = null
  dragOverIdx: number | null = null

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

  get totalCommandCount(): number {
    return this.hub.store.groups.reduce((sum, g) => sum + g.commands.length, 0)
  }

  get selectedGroupIndex(): number {
    if (!this.selectedGroup) return -1
    return this.hub.store.groups.findIndex(g => g.id === this.selectedGroup.id)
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
    setTimeout(() => this.hub.syncHotkeySuspension(), 0)
  }

  private isCopyOrEditShortcut(ev: KeyboardEvent): boolean {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return false
    const key = ev.key.toLowerCase()
    const code = ev.code
    if (!ev.shiftKey && (key === 'c' || code === 'KeyC')) return true
    if (!this.hub.isEditableTarget(ev.target)) return false
    return (
      key === 'x' || code === 'KeyX' ||
      key === 'v' || code === 'KeyV' ||
      key === 'a' || code === 'KeyA' ||
      key === 'z' || code === 'KeyZ' ||
      key === 'y' || code === 'KeyY'
    )
  }

  onUiFocusIn(ev: FocusEvent): void {
    if (this.hub.isEditableTarget(ev.target)) {
      this.hub.suspendHotkeys()
    }
  }

  onUiFocusOut(ev: FocusEvent): void {
    const next = ev.relatedTarget as Node | null
    if (next && this.hub.isEditableTarget(next) && this.hub.isElementInsideCommandHub(next)) {
      return
    }
    setTimeout(() => this.hub.syncHotkeySuspension(), 0)
  }

  onUiKeydown(ev: KeyboardEvent): void {
    if (this.isCopyOrEditShortcut(ev)) {
      ev.stopPropagation()
      this.hub.clearHotkeysBuffer()
    }
  }

  onUiKeyup(ev: KeyboardEvent): void {
    if (this.isCopyOrEditShortcut(ev)) {
      ev.stopPropagation()
      this.hub.clearHotkeysBuffer()
    }
  }

  selectGroup(g: CommandGroup): void {
    this.selectedGroup = g
  }

  addNewGroup(): void {
    const g = this.hub.addGroup(`${this.hub.t('newGroupDefault')} ${this.hub.store.groups.length + 1}`)
    this.selectedGroup = g
  }

  moveSelectedGroup(delta: -1 | 1): void {
    const idx = this.selectedGroupIndex
    if (idx < 0) return
    const nextIdx = idx + delta
    if (nextIdx < 0 || nextIdx >= this.hub.store.groups.length) return
    this.hub.reorderGroups(idx, nextIdx)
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

  setCommandColor(cmd: CommandItem, color: string): void {
    cmd.color = color
    this.hub.save()
  }

  toggleCommandFlag(cmd: CommandItem, key: 'appendNewline' | 'confirm'): void {
    cmd[key] = !cmd[key]
    this.hub.save()
  }

  setCommandDelay(cmd: CommandItem, raw: any): void {
    const num = Number(raw)
    cmd.lineDelayMs = Number.isFinite(num) && num >= 0 ? Math.round(num) : this.hub.store.defaultLineDelayMs
    this.hub.save()
  }

  onDragStartCmd(idx: number): void {
    this.dragIdx = idx
  }

  onDragOverCmd(ev: DragEvent, idx: number): void {
    if (this.dragIdx === null) return
    ev.preventDefault()
    this.dragOverIdx = idx
  }

  onDragLeaveCmd(idx: number): void {
    if (this.dragOverIdx === idx) this.dragOverIdx = null
  }

  onDropCmd(toIdx: number): void {
    if (this.dragIdx !== null && this.dragIdx !== toIdx) {
      this.hub.reorderCommands(this.selectedGroup.id, this.dragIdx, toIdx)
    }
    this.dragIdx = null
    this.dragOverIdx = null
  }

  onDragEndCmd(): void {
    this.dragIdx = null
    this.dragOverIdx = null
  }

  async onFileSelected(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement
    const files = input.files ? Array.from(input.files) : []
    if (files.length === 0) return

    try {
      const merged: ImportedGroup[] = []
      let encryptedSeen = false
      for (const file of files) {
        try {
          const buffer = await file.arrayBuffer()
          const groups = await parseImportBufferAsync(buffer, this.importFormat, file.name)
          merged.push(...groups)
        } catch (fileErr: any) {
          if (fileErr?.code === 'ARCHIVE_ENCRYPTED') {
            encryptedSeen = true
          } else {
            throw fileErr
          }
        }
      }
      this.previewGroups = merged
      if (this.previewGroups.length === 0) {
        if (encryptedSeen) {
          this.notifications.error(this.hub.t('noticeArchiveEncrypted'))
        } else {
          this.notifications.error(this.hub.t('noticeParseEmpty'))
        }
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
