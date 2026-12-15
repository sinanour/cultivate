import Box from '@cloudscape-design/components/box';
import * as awsui from '@cloudscape-design/design-tokens';

interface TableSkeletonProps {
  rows?: number;
  columns?: number;
}

export function TableSkeleton({ rows = 5, columns = 4 }: TableSkeletonProps) {
  return (
    <div>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <Box key={`skeleton-row-${rowIndex}`} padding="s">
          <div style={{ display: 'flex', gap: '16px' }}>
            {Array.from({ length: columns }).map((_, colIndex) => (
              <div
                key={`skeleton-col-${colIndex}`}
                style={{
                  flex: 1,
                  height: '20px',
                  backgroundColor: awsui.colorBorderDividerDefault,
                  borderRadius: '4px',
                  animation: 'pulse 1.5s ease-in-out infinite',
                }}
              />
            ))}
          </div>
        </Box>
      ))}
      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.5; }
        }
      `}</style>
    </div>
  );
}
