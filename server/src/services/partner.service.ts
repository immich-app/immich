import { BadRequestException, Injectable } from '@nestjs/common';
import { Partner } from 'src/database.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { PartnerCreateDto, PartnerResponseDto, PartnerSearchDto, PartnerUpdateDto } from 'src/dtos/partner.dto.js';
import { mapUser } from 'src/dtos/user.dto.js';
import { SharingDirection } from 'src/enum.js';
import { PartnerIds } from 'src/repositories/partner.repository.js';
import { Resource } from 'src/resource-paths.js';
import { BaseService } from 'src/services/base.service.js';

@Injectable()
export class PartnerService extends BaseService {
  async create(auth: AuthDto, { sharedWithId }: PartnerCreateDto): Promise<PartnerResponseDto> {
    const partnerId: PartnerIds = { sharedById: auth.user.id, sharedWithId };
    const exists = await this.partnerRepository.get(partnerId);
    if (exists) {
      throw new BadRequestException(`Partner already exists`);
    }

    const user = await this.userRepository.get(sharedWithId, {});
    if (!user) {
      this.logger.debug('Partner creation failed: user not found');
      throw new BadRequestException('Invalid user');
    }

    const partner = await this.partnerRepository.create(partnerId);
    this.resourceRepository.send({ userIds: [auth.user.id, sharedWithId], changed: [Resource.partners()] });
    this.resourceRepository.send({ userIds: [sharedWithId], changed: [Resource.mapMarkers()] });
    return this.mapPartner(partner, SharingDirection.SharedBy);
  }

  async remove(auth: AuthDto, sharedWithId: string): Promise<void> {
    const partnerId: PartnerIds = { sharedById: auth.user.id, sharedWithId };
    const partner = await this.partnerRepository.get(partnerId);
    if (!partner) {
      throw new BadRequestException('Partner not found');
    }

    await this.partnerRepository.remove(partnerId);
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.partners()] });
    this.resourceRepository.send({ userIds: [sharedWithId], changed: [Resource.partners(), Resource.mapMarkers()] });
  }

  async search(auth: AuthDto, { direction }: PartnerSearchDto): Promise<PartnerResponseDto[]> {
    const partners = await this.partnerRepository.getAll(auth.user.id);
    const key = direction === SharingDirection.SharedBy ? 'sharedById' : 'sharedWithId';
    return partners
      .filter((partner): partner is Partner => !!(partner.sharedBy && partner.sharedWith)) // Filter out soft deleted users
      .filter((partner) => partner[key] === auth.user.id)
      .map((partner) => this.mapPartner(partner, direction));
  }

  async update(auth: AuthDto, otherUserId: string, dto: PartnerUpdateDto): Promise<PartnerResponseDto> {
    if (dto.inTimeline === undefined && dto.allowDelete === undefined) {
      throw new BadRequestException('At least one of inTimeline or allowDelete must be provided');
    }

    // A pair of users can share in both directions, so resolve each field against the record it belongs to:
    // allowDelete lives on the record owned by the auth user, inTimeline on the record owned by the other user.
    const asOwner = await this.partnerRepository.get({ sharedById: auth.user.id, sharedWithId: otherUserId });
    const asReceiver = await this.partnerRepository.get({ sharedById: otherUserId, sharedWithId: auth.user.id });

    if (!asOwner && !asReceiver) {
      throw new BadRequestException('Not found or no partner.update access');
    }

    if (dto.allowDelete !== undefined && !asOwner) {
      throw new BadRequestException('Only the owner can update allowDelete');
    }
    if (dto.inTimeline !== undefined && !asReceiver) {
      throw new BadRequestException('Only the receiver can update inTimeline');
    }

    let entity = asOwner ?? asReceiver!;
    let direction = asOwner ? SharingDirection.SharedBy : SharingDirection.SharedWith;
    if (asOwner && dto.allowDelete !== undefined) {
      entity = await this.partnerRepository.update(
        { sharedById: auth.user.id, sharedWithId: otherUserId },
        { allowDelete: dto.allowDelete },
      );
    }
    if (asReceiver && dto.inTimeline !== undefined) {
      entity = await this.partnerRepository.update(
        { sharedById: otherUserId, sharedWithId: auth.user.id },
        { inTimeline: dto.inTimeline },
      );
      direction = SharingDirection.SharedWith;
    }

    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.partners()] });
    this.resourceRepository.send({ userIds: [otherUserId], changed: [Resource.partners()] });
    return this.mapPartner(entity, direction);
  }

  private mapPartner(partner: Partner, direction: SharingDirection): PartnerResponseDto {
    // this is opposite to return the non-me user of the "partner"
    const sharedUser = direction === SharingDirection.SharedBy ? partner.sharedWith : partner.sharedBy;
    const user = mapUser(sharedUser);

    return { ...user, inTimeline: partner.inTimeline, allowDelete: partner.allowDelete };
  }
}
