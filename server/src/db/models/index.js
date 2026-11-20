// Inițializarea modelelor și a asocierilor.
// Asocierile au `constraints: false`: cheile străine există deja în migrări (ON DELETE RESTRICT),
// iar Sequelize nu trebuie să încerce să le gestioneze el.
import { initDiscipline } from './discipline.js';
import { initGrade } from './grade.js';
import { initImport } from './import.js';
import { initNotification } from './notification.js';
import { initRowError } from './row-error.js';
import { initSession } from './session.js';
import { initStudent } from './student.js';
import { initUser } from './user.js';

export function initModels(sequelize) {
  const User = initUser(sequelize);
  const Student = initStudent(sequelize);
  const Discipline = initDiscipline(sequelize);
  const Session = initSession(sequelize);
  const Import = initImport(sequelize);
  const Grade = initGrade(sequelize);
  const RowError = initRowError(sequelize);
  const Notification = initNotification(sequelize);

  const fk = (foreignKey) => ({ foreignKey, constraints: false });

  User.hasMany(Discipline, { ...fk('professorId'), as: 'disciplines' });
  Discipline.belongsTo(User, { ...fk('professorId'), as: 'professor' });

  User.hasMany(Import, { ...fk('uploaderId'), as: 'imports' });
  Import.belongsTo(User, { ...fk('uploaderId'), as: 'uploader' });

  Grade.belongsTo(Student, { ...fk('studentId'), as: 'student' });
  Grade.belongsTo(Discipline, { ...fk('disciplineId'), as: 'discipline' });
  Grade.belongsTo(Session, { ...fk('sessionId'), as: 'session' });
  Grade.belongsTo(Import, { ...fk('importId'), as: 'import' });
  Student.hasMany(Grade, { ...fk('studentId'), as: 'grades' });
  Discipline.hasMany(Grade, { ...fk('disciplineId'), as: 'grades' });
  Session.hasMany(Grade, { ...fk('sessionId'), as: 'grades' });
  Import.hasMany(Grade, { ...fk('importId'), as: 'grades' });

  Import.hasMany(RowError, { ...fk('importId'), as: 'rowErrors' });
  RowError.belongsTo(Import, { ...fk('importId'), as: 'import' });

  Import.hasMany(Notification, { ...fk('importId'), as: 'notifications' });
  Notification.belongsTo(Import, { ...fk('importId'), as: 'import' });

  return { User, Student, Discipline, Session, Import, Grade, RowError, Notification };
}
