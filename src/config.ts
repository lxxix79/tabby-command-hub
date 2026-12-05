import { Injectable } from '@angular/core'
import { ConfigProvider, HotkeyDescription, HotkeyProvider } from 'tabby-core'
import { DEFAULT_CONFIG } from './models'

@Injectable()
export class CommandHubConfigProvider extends ConfigProvider {
  defaults = {
    commandHub: JSON.parse(JSON.stringify(DEFAULT_CONFIG)),
    hotkeys: {
      'command-hub:toggle-bar': ['Ctrl-Shift-B'],
      'command-hub:toggle-input': ['Ctrl-Shift-M'],
    },
  }
}

@Injectable()
export class CommandHubHotkeyProvider extends HotkeyProvider {
  async provide(): Promise<HotkeyDescription[]> {
    return [
      {
        id: 'command-hub:toggle-bar',
        name: 'Command Hub: Toggle Bottom Bar / 折叠或展开底栏',
      },
      {
        id: 'command-hub:toggle-input',
        name: 'Command Hub: Toggle Input Bar / 显示或隐藏输入栏',
      },
    ]
  }
}
