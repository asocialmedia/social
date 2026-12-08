ALTER TABLE public.comments ADD CONSTRAINT asm_test_reject_comment_delete
CHECK (id <> 'asm-test-protected-comment' OR NOT deleted) NOT VALID
