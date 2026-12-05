import { CommonModule } from '@angular/common'
import { NgModule } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { ConfigProvider, HotkeyProvider } from 'tabby-core'
import { SettingsTabProvider } from 'tabby-settings'
import { CommandBarComponent } from './components/commandBar.component'
import {
  CommandHubSettingsTabComponent,
  CommandHubSettingsTabProvider,
} from './components/settingsTab.component'
import { CommandHubConfigProvider, CommandHubHotkeyProvider } from './config'
import { CommandHubService } from './services/commandHub.service'

@NgModule({
  imports: [CommonModule, FormsModule],
  declarations: [CommandBarComponent, CommandHubSettingsTabComponent],
  providers: [
    { provide: ConfigProvider, useClass: CommandHubConfigProvider, multi: true },
    { provide: HotkeyProvider, useClass: CommandHubHotkeyProvider, multi: true },
    { provide: SettingsTabProvider, useClass: CommandHubSettingsTabProvider, multi: true },
  ],
})
export default class CommandHubModule {
  constructor(commandHub: CommandHubService) {
    commandHub.init(CommandBarComponent)
  }
}
