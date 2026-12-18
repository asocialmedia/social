UPDATE safety_events SET reason = '' WHERE id IN (SELECT id FROM safety_events WHERE action = 'submitted' AND reason <> '' AND "createdAt" <= now() - interval '30 days' LIMIT 500)
