ALTER TABLE public.message_conversation_members
ADD CONSTRAINT asm_test_reject_read CHECK ("lastReadSequence" IS DISTINCT FROM 14731) NOT VALID
