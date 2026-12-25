import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Badge } from '../Badge';

describe('Badge', () => {
  it('keeps its text on one line', () => {
    render(<Badge color="blue">Read and change</Badge>);
    expect(screen.getByText('Read and change')).toHaveStyle({ whiteSpace: 'nowrap' });
  });

  it('keeps the native attributes it is given', () => {
    render(
      <Badge nativeAttributes={{ title: 'Predefined type', style: { marginLeft: '4px' } }}>Predefined</Badge>,
    );
    const badge = screen.getByText('Predefined');
    expect(badge).toHaveAttribute('title', 'Predefined type');
    expect(badge).toHaveStyle({ whiteSpace: 'nowrap', marginLeft: '4px' });
  });
});
