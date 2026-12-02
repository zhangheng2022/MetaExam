
ALTER TABLE question_banks ADD COLUMN deleted boolean NOT NULL DEFAULT false;
ALTER TABLE questions ADD COLUMN deleted boolean NOT NULL DEFAULT false;
ALTER TABLE question_imports ADD COLUMN hidden boolean NOT NULL DEFAULT false;
CREATE TABLE record_archives (
 kind text NOT NULL CHECK(kind IN ('paper','exam')),
 id uuid NOT NULL, archived boolean NOT NULL, revision integer NOT NULL CHECK(revision>0),
 paper_id uuid REFERENCES papers(id), exam_id uuid REFERENCES exams(id),
 CHECK((kind='paper' AND paper_id IS NOT NULL AND paper_id=id AND exam_id IS NULL)
    OR (kind='exam' AND exam_id IS NOT NULL AND exam_id=id AND paper_id IS NULL)),
 PRIMARY KEY(kind,id)
);
CREATE OR REPLACE FUNCTION guard_exam_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'draft' THEN RAISE EXCEPTION 'EXAM_IMMUTABLE'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='DELETE' AND OLD.status='draft' THEN RETURN OLD; END IF;
 IF OLD.status='cancelled' OR TG_OP='DELETE' THEN RAISE EXCEPTION 'EXAM_IMMUTABLE'; END IF;
 IF OLD.status='published' THEN
  IF NEW.status<>'cancelled' OR clock_timestamp()>=OLD.starts_at OR
   (to_jsonb(NEW)-ARRAY['status','cancelled_at','cancellation_reason','revision','updated_at']) IS DISTINCT FROM
   (to_jsonb(OLD)-ARRAY['status','cancelled_at','cancellation_reason','revision','updated_at'])
  THEN RAISE EXCEPTION 'EXAM_IMMUTABLE'; END IF;
 ELSIF NEW.status='cancelled' THEN RAISE EXCEPTION 'INVALID_EXAM_TRANSITION';
 ELSIF NEW.status='published' THEN
  IF clock_timestamp()>=NEW.starts_at OR NOT EXISTS(SELECT 1 FROM exam_roster WHERE exam_id=NEW.id)
   OR NOT EXISTS(SELECT 1 FROM exam_classes WHERE exam_id=NEW.id)
   OR NOT EXISTS(SELECT 1 FROM paper_versions v JOIN papers p ON p.id=v.paper_id WHERE v.id=NEW.paper_version_id AND v.course_id=NEW.course_id AND p.status='frozen')
  THEN RAISE EXCEPTION 'INVALID_EXAM_PUBLICATION'; END IF;
 END IF;
 RETURN NEW;
END; $$;
