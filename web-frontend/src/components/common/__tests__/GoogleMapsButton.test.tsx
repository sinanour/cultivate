import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { GoogleMapsButton } from '../GoogleMapsButton';

describe('GoogleMapsButton', () => {
  it('links to the address in Google Maps in a new tab', () => {
    render(<GoogleMapsButton address=" 12 Main St #4 & Co, Montréal " />);

    const link = screen.getByRole('link', { name: /View in Google Maps/ });
    expect(link).toHaveTextContent('View in Google Maps');
    expect(link.querySelector('img')).toHaveAttribute('src', '/icons/google-maps.svg');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    const url = new URL(link.getAttribute('href')!);
    expect(url.origin + url.pathname).toBe('https://www.google.com/maps/search/');
    expect(url.searchParams.get('query')).toBe('12 Main St #4 & Co, Montréal');
  });

  it('is disabled without an address', () => {
    render(<GoogleMapsButton address="  " />);
    const link = screen.getByText('View in Google Maps').closest('a');
    expect(link).not.toHaveAttribute('href');
    expect(link).toHaveAttribute('aria-disabled', 'true');
  });
});
