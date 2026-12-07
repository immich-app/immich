import { Command, CommandRunner } from 'nest-commander';
import { CliService } from 'src/services/cli.service.js';

@Command({
  name: 'setup-enable',
  description: 'Make the initial admin setup available again',
})
export class EnableSetupCommand extends CommandRunner {
  constructor(private service: CliService) {
    super();
  }

  async run(): Promise<void> {
    const { alreadyEnabled } = await this.service.enableSetup();
    console.log(alreadyEnabled ? 'Setup is already enabled!' : 'Setup has been enabled.');
  }
}

@Command({
  name: 'setup-disable',
  description: 'Mark the initial admin setup as complete',
})
export class DisableSetupCommand extends CommandRunner {
  constructor(private service: CliService) {
    super();
  }

  async run(): Promise<void> {
    const { alreadyDisabled } = await this.service.disableSetup();
    console.log(alreadyDisabled ? 'Setup is already disabled!' : 'Setup has been disabled.');
  }
}
