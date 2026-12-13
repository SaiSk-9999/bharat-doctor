import { randomUUID, createHash } from 'node:crypto';
import { db, one, all, run, json, tx, nowISO, audit } from './db.js';
import { AppError } from './schedule.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS ai_threads (
    id TEXT PRIMARY KEY, clinic_id INTEGER NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL, subject INTEGER NOT NULL,
    title TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ai_thread_scope ON ai_threads(clinic_id,actor,role,subject,archived,updated_at);
  CREATE TABLE IF NOT EXISTS ai_messages (
    id INTEGER PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES ai_threads(id) ON DELETE CASCADE,
    request_id TEXT, speaker TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL,
    UNIQUE(thread_id, request_id)
  );
  CREATE TABLE IF NOT EXISTS ai_task_state (
    thread_id TEXT PRIMARY KEY REFERENCES ai_threads(id) ON DELETE CASCADE, context TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_action_proposals (
    id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES ai_threads(id) ON DELETE CASCADE,
    tool TEXT NOT NULL, args TEXT NOT NULL, fingerprint TEXT NOT NULL, view TEXT NOT NULL,
    status TEXT NOT NULL, expires_at INTEGER NOT NULL, revision INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ai_one_pending ON ai_action_proposals(thread_id) WHERE status='pending';
  CREATE TABLE IF NOT EXISTS ai_action_executions (
    id TEXT PRIMARY KEY, proposal_id TEXT NOT NULL UNIQUE REFERENCES ai_action_proposals(id) ON DELETE CASCADE,
    tool TEXT NOT NULL, result TEXT NOT NULL, executed_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_knowledge_entries (
    clinic_id INTEGER NOT NULL, kind TEXT NOT NULL, locale TEXT NOT NULL, value TEXT NOT NULL,
    approved_by INTEGER NOT NULL, approved_at TEXT NOT NULL, PRIMARY KEY(clinic_id,kind,locale)
  );
`);

const scope = s => [s.clinicId, s.actor, s.role, s.subject];
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const shape = r => ({ id:r.id, title:r.title, archived:!!r.archived, revision:r.revision, updatedAt:r.updated_at });

export function owned(s, id) {
  const row = one('SELECT * FROM ai_threads WHERE id=? AND clinic_id=? AND actor=? AND role=? AND subject=?', id, ...scope(s));
  if (!row) throw new AppError('not_found','Conversation not found.',404);
  return row;
}

export function list(s) {
  return all('SELECT * FROM ai_threads WHERE clinic_id=? AND actor=? AND role=? AND subject=? ORDER BY archived, updated_at DESC LIMIT 60', ...scope(s)).map(shape);
}

export function create(s) {
  const id = randomUUID();
  const time = nowISO();
  run('INSERT INTO ai_threads(id,clinic_id,actor,role,subject,title,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',
    id,...scope(s),'New conversation',time,time);
  return shape(owned(s,id));
}

export function update(s,id,body) {
  return tx(() => {
    const row = owned(s,id);
    const title = typeof body.title === 'string' ? body.title.trim().slice(0,64) : row.title;
    if (!title) throw new AppError('title','Enter a conversation title.');
    const archived = typeof body.archived === 'boolean' ? Number(body.archived) : row.archived;
    if (archived) clearProposal(id,'cancelled');
    run('UPDATE ai_threads SET title=?, archived=?, revision=revision+1, updated_at=? WHERE id=?',title,archived,nowISO(),id);
    return shape(owned(s,id));
  });
}

export function remove(s,id) {
  owned(s,id);
  run('DELETE FROM ai_threads WHERE id=?',id);
}

export const contextOf = id => json(one('SELECT context FROM ai_task_state WHERE thread_id=?',id)?.context,{});
const saveContext = (id,context) => run('INSERT INTO ai_task_state VALUES(?,?) ON CONFLICT(thread_id) DO UPDATE SET context=excluded.context',id,JSON.stringify(context));
const append = (id,speaker,content,requestId = null) => run('INSERT INTO ai_messages(thread_id,request_id,speaker,content,created_at) VALUES(?,?,?,?,?)',
  id,requestId,speaker,JSON.stringify(content),nowISO());

export function pending(id) {
  return one("SELECT * FROM ai_action_proposals WHERE thread_id=? AND status='pending'",id);
}
function clearProposal(id,state) {
  run("UPDATE ai_action_proposals SET status=? WHERE thread_id=? AND status='pending'",state,id);
}
function showProposal(p) {
  return p && p.expires_at > Date.now() ? { id:p.id, ...json(p.view,{}), expiresAt:p.expires_at } : null;
}

export function read(s,id) {
  const thread = shape(owned(s,id));
  const messages = all('SELECT * FROM (SELECT * FROM ai_messages WHERE thread_id=? ORDER BY id DESC LIMIT 100) ORDER BY id',id)
    .map(m=>({ id:m.id, speaker:m.speaker, content:json(m.content,{}), createdAt:m.created_at }));
  return { thread,messages,proposal:showProposal(pending(id)) };
}

function assertRevision(row,revision) {
  if (row.archived) throw new AppError('archived','Restore this conversation before continuing.',409);
  if (!Number.isInteger(revision) || row.revision !== revision) {
    throw new AppError('stale','This conversation changed. Review the latest state and try again.',409);
  }
}

function advance(id) {
  run('UPDATE ai_threads SET revision=revision+1, updated_at=? WHERE id=?',nowISO(),id);
}

export function finishTurn(s,id,{revision,requestId,text,locale},answer) {
  return tx(() => {
    const row = owned(s,id);
    if (one('SELECT 1 FROM ai_messages WHERE thread_id=? AND request_id=?',id,requestId)) return { ...read(s,id), duplicate:true };
    assertRevision(row,revision);
    const result = answer();
    const { context, proposal, preserveProposal = false, ...visible } = result;
    if (!preserveProposal) clearProposal(id,'superseded');
    if (proposal) {
      run('INSERT INTO ai_action_proposals VALUES(?,?,?,?,?,?,?,?,?)',randomUUID(),id,proposal.tool,
        JSON.stringify(proposal.args),proposal.fingerprint,JSON.stringify(proposal.view),'pending',Date.now()+300000,revision+1);
    } else if (preserveProposal) {
      run("UPDATE ai_action_proposals SET revision=? WHERE thread_id=? AND status='pending'",revision+1,id);
    }
    saveContext(id,{ ...context, locale });
    append(id,'user',{ text,locale },requestId);
    append(id,'assistant',{ ...visible, locale });
    if (row.title === 'New conversation') {
      run('UPDATE ai_threads SET title=? WHERE id=?', s.role === 'patient' ? 'Care conversation' : 'Clinic conversation', id);
    }
    advance(id);
    return read(s,id);
  });
}

export function decide(s,id,proposalId,revision,decision,perform, spoken = null) {
  return tx(() => {
    const row = owned(s,id);
    if (spoken && one('SELECT 1 FROM ai_messages WHERE thread_id=? AND request_id=?',id,spoken.requestId)) return { ...read(s,id), duplicate:true };
    const p = one('SELECT * FROM ai_action_proposals WHERE id=? AND thread_id=?',proposalId,id);
    if (!p) throw new AppError('not_found','Proposal not found.',404);
    const executed = one('SELECT result FROM ai_action_executions WHERE proposal_id=?',p.id);
    if (executed && decision === 'confirm') return { ...read(s,id), receipt:json(executed.result,{}), duplicate:true };
    assertRevision(row,revision);
    if (p.status !== 'pending' || p.expires_at <= Date.now() || p.revision !== revision) {
      throw new AppError('stale_proposal','This proposal has expired or changed. Ask for a fresh preview.',409);
    }
    const old = contextOf(id);
    if (spoken) {
      old.locale=spoken.locale;
      append(id,'user',{text:spoken.text,locale:spoken.locale},spoken.requestId);
    }
    let receipt;
    if (decision === 'cancel') {
      clearProposal(id,'cancelled');
      const taskKey={vitalsWrite:'vitalsTask',consultNote:'noteTask',registration:'registration'}[p.tool];
      if (taskKey) delete old[taskKey];
      saveContext(id,{...old,offers:[],offerUntil:0});
      append(id,'assistant',{ text:'Proposal cancelled. No changes were saved.', locale:old.locale });
    } else {
      const result = perform(p.tool,json(p.args,{}),p.fingerprint);
      const executionId = randomUUID();
      receipt = { ...result.receipt, executionId, tool:p.tool, recordedAt:nowISO() };
      run('INSERT INTO ai_action_executions VALUES(?,?,?,?,?)',executionId,p.id,p.tool,JSON.stringify(receipt),receipt.recordedAt);
      clearProposal(id,'confirmed');
      audit(s.staff || {name:'Patient workspace',role:'patient',clinic_id:s.clinicId},'ai.action','ai_execution',executionId,null,
        {tool:p.tool,recordId:receipt.recordId});
      saveContext(id,{ ...old,...result.context,offers:[],offerUntil:0 });
      append(id,'assistant',{ text:result.text, locale:old.locale, link:result.link, receipt });
    }
    advance(id);
    return { ...read(s,id), receipt };
  });
}
