import Button from '@cloudscape-design/components/button';

interface GoogleMapsButtonProps {
  address: string;
}

/** Opens an address in Google Maps in a new browser tab. */
export function GoogleMapsButton({ address }: GoogleMapsButtonProps) {
  const query = address?.trim() ?? '';

  return (
    <Button
      iconUrl="/icons/google-maps.svg"
      iconAlt="" // decorative: the button has its own label
      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`}
      target="_blank"
      disabled={!query}
    >
      View in Google Maps
    </Button>
  );
}
