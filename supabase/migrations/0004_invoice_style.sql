-- Per-brand default style for the A4 invoice (modern, classic, minimal, bold, elegant).
ALTER TABLE brands ADD COLUMN IF NOT EXISTS invoice_style TEXT NOT NULL DEFAULT 'modern';
