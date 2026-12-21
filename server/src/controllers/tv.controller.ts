import { Body, Controller, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from 'src/decorators';
import { AuthDto } from 'src/dtos/auth.dto';
import { TvLaunchDto } from 'src/dtos/tv.dto';
import { ApiTag, Permission } from 'src/enum';
import { Auth, Authenticated } from 'src/middleware/auth.guard';
import { TvService } from 'src/services/tv.service';

@ApiTags(ApiTag.Tv)
@Controller('tv')
export class TvController {
  constructor(private service: TvService) {}

  @Post('launch')
  @Authenticated({ permission: Permission.AssetView })
  @Endpoint({
    summary: 'Launch an asset on a TV',
    description: 'Pairs with the TV if needed and launches the installed Immich app with the given asset id.',
  })
  async launch(@Auth() auth: AuthDto, @Body() dto: TvLaunchDto) {
    const ok = await this.service.launch(dto.host, dto.assetId);
    if (!ok) {
      throw new Error('TV did not launch the app');
    }
    return { success: true };
  }
}