import { Badge } from '../common/Badge';
import type { Venue } from '../../types';

export function VenueTypeBadge({ venueType }: Pick<Venue, 'venueType'>) {
  if (!venueType) return null;
  return venueType === 'PRIVATE_RESIDENCE' ? (
    <Badge color="green">Private Residence</Badge>
  ) : (
    <Badge color="severity-medium">Public Building</Badge>
  );
}
