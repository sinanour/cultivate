import CloudscapeBadge, { type BadgeProps } from '@cloudscape-design/components/badge';

export type { BadgeProps };

/**
 * The CloudScape badge, kept on one line: CloudScape lets a badge's text wrap whenever its container gets narrow (a
 * table cell, a mobile card), which splits it into a two-line pill. Use this everywhere instead of the CloudScape one;
 * ESLint refuses direct imports of it.
 */
export function Badge({ nativeAttributes, ...props }: BadgeProps) {
  return (
    <CloudscapeBadge
      {...props}
      nativeAttributes={{ ...nativeAttributes, style: { ...nativeAttributes?.style, whiteSpace: 'nowrap' } }}
    />
  );
}

export default Badge;
