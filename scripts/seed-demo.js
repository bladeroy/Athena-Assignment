import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool } from '../src/db.js';

const passwordHash = await bcrypt.hash('password123', 12);

try {
  await pool.query('BEGIN');

  const program = (await pool.query(
    `INSERT INTO programs (external_id, tenant_key, name, description)
     VALUES ('village-health-triage', 'village-health-triage',
       'Village Health Triage Program',
       'Offline patient triage and doctor review for remote villages.')
     ON CONFLICT (external_id) DO UPDATE SET name=EXCLUDED.name,
       tenant_key=EXCLUDED.tenant_key,description=EXCLUDED.description,updated_at=now()
     RETURNING id`,
  )).rows[0];

  const users = {};
  for (const person of [
    ['admin@example.com', 'Suman', 'Rao', 'supervisor'],
    ['agent@example.com', 'Rina', 'Kumari', 'field_agent'],
    ['agent2@example.com', 'Anita', 'Patel', 'field_agent'],
    ['doctor@example.com', 'Dr. Arjun', 'Mehta', 'doctor'],
  ]) {
    const row = (await pool.query(
      `INSERT INTO users (email,password_hash,first_name,last_name,role,program_id)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (email) DO UPDATE SET password_hash=EXCLUDED.password_hash,
         first_name=EXCLUDED.first_name,last_name=EXCLUDED.last_name,
         role=EXCLUDED.role,program_id=EXCLUDED.program_id,updated_at=now()
       RETURNING id`,
      [person[0], passwordHash, person[1], person[2], person[3], program.id],
    )).rows[0];
    users[person[0]] = row.id;
  }

  const fieldSchema = [
    { key: 'patientName', label: 'Patient name', type: 'text', required: true, scope: 'case' },
    { key: 'age', label: 'Age', type: 'number', required: true, min: 0, max: 120, scope: 'case' },
    { key: 'gender', label: 'Gender', type: 'text', required: true, scope: 'case' },
    { key: 'primaryComplaint', label: 'Primary complaint', type: 'text', required: true, scope: 'case' },
    { key: 'symptomStartDate', label: 'Symptoms started on', type: 'text', required: false, scope: 'case' },
    { key: 'knownConditions', label: 'Known conditions', type: 'text', required: false, scope: 'case' },
    { key: 'riskLevel', label: 'Initial risk level', type: 'text', required: true, scope: 'case' },
    { key: 'temperatureF', label: 'Temperature (°F)', type: 'number', required: true, min: 90, max: 110, scope: 'activity' },
    { key: 'pulseBpm', label: 'Pulse (bpm)', type: 'number', required: true, min: 30, max: 220, scope: 'activity' },
    { key: 'spo2Percent', label: 'SpO₂ (%)', type: 'number', required: true, min: 90, max: 100, scope: 'activity' },
    { key: 'bloodPressure', label: 'Blood pressure', type: 'text', required: false, scope: 'activity' },
    { key: 'symptoms', label: 'Symptoms', type: 'text', required: true, scope: 'activity' },
    { key: 'dangerSigns', label: 'Danger signs', type: 'text', required: false, scope: 'activity' },
    { key: 'medicineGiven', label: 'Medicine given', type: 'text', required: false, scope: 'activity' },
    { key: 'referredToPhc', label: 'Referred to PHC', type: 'boolean', required: false, scope: 'activity' },
  ];

  const caseType = (await pool.query(
    `INSERT INTO case_types (program_id,code,name,description,field_schema)
     VALUES ($1,'PATIENT_TRIAGE','Patient Triage Case',
       'Village patient symptoms, vital signs, referral, and follow-up',$2)
     ON CONFLICT (program_id,code) DO UPDATE SET name=EXCLUDED.name,
       description=EXCLUDED.description,field_schema=EXCLUDED.field_schema,updated_at=now()
     RETURNING id`,
    [program.id, JSON.stringify(fieldSchema)],
  )).rows[0];

  await pool.query(`DELETE FROM cases WHERE case_number LIKE 'FARM-%'`);

  const demoCases = [
    ['PT-001', 'Rekha Devi — fever and weakness', 'active', 'high', 'Rampur',
      { patientName: 'Rekha Devi', age: 34, gender: 'Female', primaryComplaint: 'Fever and weakness', symptomStartDate: '2026-06-20', knownConditions: 'Diabetes', riskLevel: 'High' }, 'agent@example.com'],
    ['PT-002', 'Mohan Das — chest pain', 'review', 'high', 'Bhairavpur',
      { patientName: 'Mohan Das', age: 62, gender: 'Male', primaryComplaint: 'Chest pain and breathlessness', symptomStartDate: '2026-06-24', knownConditions: 'Hypertension', riskLevel: 'High' }, 'agent@example.com'],
    ['PT-003', 'Baby Riya — persistent fever', 'active', 'high', 'Lakshmipur',
      { patientName: 'Riya', age: 2, gender: 'Female', primaryComplaint: 'Persistent fever and poor feeding', symptomStartDate: '2026-06-23', knownConditions: 'None reported', riskLevel: 'High' }, 'agent2@example.com'],
    ['PT-004', 'Kamla Bai — antenatal follow-up', 'open', 'normal', 'Sundarpur',
      { patientName: 'Kamla Bai', age: 27, gender: 'Female', primaryComplaint: 'Pregnancy follow-up', symptomStartDate: '2026-06-25', knownConditions: 'Pregnant, 32 weeks', riskLevel: 'Medium' }, 'agent2@example.com'],
  ];

  for (const item of demoCases) {
    const caseRow = (await pool.query(
      `INSERT INTO cases (external_id,program_id,case_type_id,case_number,title,status,priority,location,data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (case_number) DO UPDATE SET external_id=EXCLUDED.external_id,
         program_id=EXCLUDED.program_id,case_type_id=EXCLUDED.case_type_id,
         title=EXCLUDED.title,status=EXCLUDED.status,priority=EXCLUDED.priority,
         location=EXCLUDED.location,data=EXCLUDED.data,updated_at=now()
       RETURNING id`,
      [item[0].toLowerCase(), program.id, caseType.id, ...item.slice(0, 6)],
    )).rows[0];
    await pool.query(
      `UPDATE case_assignments SET unassigned_at=now()
       WHERE case_id=$1 AND unassigned_at IS NULL AND user_id<>$2`,
      [caseRow.id, users[item[6]]],
    );
    await pool.query(
      `INSERT INTO case_assignments (case_id,user_id,assigned_by_user_id)
       VALUES ($1,$2,$3)
       ON CONFLICT (case_id,user_id,assignment_role) WHERE unassigned_at IS NULL
       DO UPDATE SET updated_at=now()`,
      [caseRow.id, users[item[6]], users['admin@example.com']],
    );
  }

  const cases = (await pool.query(
    `SELECT id,case_number FROM cases WHERE program_id=$1 ORDER BY case_number`,
    [program.id],
  )).rows;
  await pool.query(`DELETE FROM data_quality_issues WHERE program_id=$1`, [program.id]);

  const riskyCase = cases.find(item => item.case_number === 'PT-003');
  for (const issue of [
    ['below_minimum', 'error', 'SpO₂ of 89% is below the safe triage threshold.', 'spo2Percent'],
    ['clinical_risk', 'warning', 'Persistent fever with poor feeding requires doctor review.', 'primaryComplaint'],
  ]) {
    await pool.query(
      `INSERT INTO data_quality_issues
       (program_id,case_id,table_name,record_external_id,issue_type,severity,description,field_name)
       VALUES ($1,$2::uuid,'cases',$2::text,$3,$4,$5,$6)`,
      [program.id, riskyCase.id, ...issue],
    );
  }

  const rekha = cases.find(item => item.case_number === 'PT-001');
  await pool.query(
    `INSERT INTO activities (case_id,user_id,activity_type,subject,notes,occurred_at,
      metadata,client_activity_id,device_id)
     VALUES ($1,$2,'home_visit','Home triage visit completed',
       'High fever and low oxygen saturation. Patient referred to the PHC.',
       now()-interval '2 hours',$3,'seed-health-visit-1','seed-health-device')
     ON CONFLICT (user_id,device_id,client_activity_id) WHERE client_activity_id IS NOT NULL
     DO UPDATE SET metadata=EXCLUDED.metadata,notes=EXCLUDED.notes,updated_at=now()`,
    [rekha.id, users['agent@example.com'], {
      temperatureF: 102.1, pulseBpm: 104, spo2Percent: 94,
      bloodPressure: '110/70', symptoms: 'Fever, cough, weakness',
      dangerSigns: 'Low SpO₂', medicineGiven: 'Paracetamol', referredToPhc: true,
    }],
  );
  await pool.query(
    `INSERT INTO external_events (source_system,event_type,external_event_id,entity_type,
      entity_external_id,payload,processed_at,status,case_id)
     VALUES ('PHC system','patient.admitted','seed-phc-admission-1','case','pt-001',
       $1,now(),'processed',$2)
     ON CONFLICT (source_system,external_event_id) DO UPDATE SET
       case_id=EXCLUDED.case_id,payload=EXCLUDED.payload,updated_at=now()`,
    [{ facility: 'Rampur Primary Health Centre', status: 'Admitted', doctor: 'Dr. Arjun Mehta' }, rekha.id],
  );

  await pool.query('COMMIT');
  console.log('Village patient triage demo ready. Login: admin@example.com / password123');
} catch (error) {
  await pool.query('ROLLBACK');
  throw error;
} finally {
  await pool.end();
}
