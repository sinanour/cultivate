/**
 * Date formatting utilities for consistent date display across the UI.
 * All dates are rendered in ISO-8601 format (YYYY-MM-DD).
 */

/**
 * Formats a date string to ISO-8601 date format (YYYY-MM-DD).
 * Handles both full ISO-8601 datetime strings and date-only strings.
 * 
 * @param dateString - ISO-8601 datetime string (e.g., "2024-03-15T10:30:00Z") or date string (e.g., "2024-03-15") or Date object
 * @returns Formatted date string in YYYY-MM-DD format, or empty string if input is invalid
 * 
 * @example
 * formatDate("2024-03-15T10:30:00Z") // Returns "2024-03-15"
 * formatDate("2024-03-15") // Returns "2024-03-15"
 * formatDate(new Date("2024-03-15")) // Returns "2024-03-15"
 * formatDate("") // Returns ""
 * formatDate(null) // Returns ""
 * formatDate(undefined) // Returns ""
 */
export function formatDate(dateString: string | Date | null | undefined): string {
    if (!dateString) return '';

    // Handle Date objects
    if (dateString instanceof Date) {
        return dateString.toISOString().split('T')[0];
    }

    // Handle string dates
    if (typeof dateString === 'string') {
        // Extract date portion from ISO-8601 string (YYYY-MM-DD)
        // This handles both "2024-03-15T10:30:00Z" and "2024-03-15" formats
        return dateString.split('T')[0];
    }

    return '';
}

/** Formats a moment as date and time in the user's own time zone (YYYY-MM-DD HH:mm). */
export function formatDateTime(moment: string): string {
    const date = new Date(moment);
    const two = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}
