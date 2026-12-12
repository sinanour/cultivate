import Badge from '@cloudscape-design/components/badge';
import type { Venue } from '../../types';

export function VenueTypeBadge({ venueType }: Pick<Venue, 'venueType'>) {
  if (!venueType) return null;
  return venueType === 'PRIVATE_RESIDENCE' ? (
    <Badge color="green">Private Residence</Badge>
  ) : (
    <Badge color="severity-medium">Public Building</Badge>
  );
}
