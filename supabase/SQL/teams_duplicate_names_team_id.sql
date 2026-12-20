-- チームは ID で区別し、同じチーム名を許可する（第三回麻雀大会で過去大会と同名のチームを作れるように）
ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_team_name_key;

-- 対局記録にチームIDを持たせる（team_name は表示用に残す）
ALTER TABLE public.match_results
  ADD COLUMN IF NOT EXISTS team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL;

UPDATE public.match_results mr
   SET team_id = t.id
  FROM public.teams t
 WHERE mr.team_id IS NULL AND mr.team_name IS NOT NULL AND mr.team_name <> ''
   AND t.team_name = mr.team_name;

CREATE INDEX IF NOT EXISTS match_results_team_id_idx ON public.match_results(team_id);

-- team_id 未指定で team_name だけ送られてきた場合の保険（同名なら一番新しいチーム）
CREATE OR REPLACE FUNCTION public.match_results_fill_team_id()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.team_id IS NULL AND NEW.team_name IS NOT NULL AND NEW.team_name <> '' THEN
    SELECT id INTO NEW.team_id FROM teams WHERE team_name = NEW.team_name
     ORDER BY created_at DESC LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_match_results_fill_team_id ON public.match_results;
CREATE TRIGGER trg_match_results_fill_team_id
  BEFORE INSERT ON public.match_results
  FOR EACH ROW EXECUTE FUNCTION public.match_results_fill_team_id();
