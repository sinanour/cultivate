import { useEffect, useState, type ReactNode } from 'react';
import Modal from '@cloudscape-design/components/modal';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import Checkbox from '@cloudscape-design/components/checkbox';
import Form from '@cloudscape-design/components/form';
import FormField from '@cloudscape-design/components/form-field';
import SpaceBetween from '@cloudscape-design/components/space-between';
import { errorMessage } from './useBulkEdit';

/** One opt-in field of the bulk edit modal. */
export interface BulkEditField<C, V = any> {
    id: string;
    /** "Set <label>" is the checkbox text. */
    label: string;
    description?: string;
    initialValue: V;
    render: (value: V, setValue: (value: V) => void) => ReactNode;
    /** The changes this value makes, or an error message. */
    toChanges: (value: V) => C | string;
}

export interface BulkEditModalProps<C> {
    visible: boolean;
    /** e.g. "3 venues" */
    subject: string;
    fields: Array<BulkEditField<C>>;
    onDismiss: () => void;
    onApply: (changes: C) => Promise<void>;
}

/**
 * Edit many records at once: only the fields the user ticks are changed, on every selected record.
 * The save is all-or-nothing on the server.
 */
export function BulkEditModal<C extends object>({ visible, subject, fields, onDismiss, onApply }: BulkEditModalProps<C>) {
    const [enabled, setEnabled] = useState<Record<string, boolean>>({});
    const [values, setValues] = useState<Record<string, unknown>>({});
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
    const [error, setError] = useState<string>();
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!visible) return;
        setEnabled({});
        setValues(Object.fromEntries(fields.map((f) => [f.id, f.initialValue])));
        setFieldErrors({});
        setError(undefined);
        // Reset only when the modal opens.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visible]);

    const anyEnabled = fields.some((f) => enabled[f.id]);

    const apply = async () => {
        const errors: Record<string, string> = {};
        let changes = {} as C;
        for (const field of fields.filter((f) => enabled[f.id])) {
            const result = field.toChanges(values[field.id]);
            if (typeof result === 'string') errors[field.id] = result;
            else changes = { ...changes, ...result };
        }
        setFieldErrors(errors);
        if (Object.keys(errors).length > 0) return;
        setSaving(true);
        setError(undefined);
        try {
            await onApply(changes);
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            visible={visible}
            onDismiss={onDismiss}
            header={`Set values on ${subject}`}
            footer={
                <Box float="right">
                    <SpaceBetween direction="horizontal" size="xs">
                        <Button variant="link" onClick={onDismiss} disabled={saving}>
                            Cancel
                        </Button>
                        <Button variant="primary" onClick={apply} loading={saving} disabled={!anyEnabled}>
                            Apply to {subject}
                        </Button>
                    </SpaceBetween>
                </Box>
            }
        >
            <Form errorText={error}>
                <SpaceBetween size="m">
                    <Box variant="p" color="text-body-secondary">
                        Tick the fields to change on every selected record. Fields you leave unticked keep their current values.
                    </Box>
                    {fields.map((field) => (
                        <SpaceBetween key={field.id} size="xs">
                            <Checkbox
                                checked={!!enabled[field.id]}
                                onChange={({ detail }) => setEnabled((e) => ({ ...e, [field.id]: detail.checked }))}
                            >
                                Set {field.label.toLowerCase()}
                            </Checkbox>
                            {enabled[field.id] && (
                                <FormField label={field.label} constraintText={field.description} errorText={fieldErrors[field.id]}>
                                    {field.render(values[field.id], (v) => setValues((vs) => ({ ...vs, [field.id]: v })))}
                                </FormField>
                            )}
                        </SpaceBetween>
                    ))}
                </SpaceBetween>
            </Form>
        </Modal>
    );
}
