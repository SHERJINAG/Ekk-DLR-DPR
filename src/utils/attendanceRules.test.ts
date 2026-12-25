import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_DLR_GROUP_PHOTOS,
  MAX_WORKERS_PER_PHOTO,
  getRequiredPhotoCount,
  isValidDlrPhotoCount,
  roleRequiresGps,
} from './attendance';
import { HR_MANAGED_ROLES } from '../types/attendance';

test('getRequiredPhotoCount enforces 1 photo per max 10 workers', () => {
  assert.equal(MAX_WORKERS_PER_PHOTO, 10);
  assert.equal(getRequiredPhotoCount(0), 1);
  assert.equal(getRequiredPhotoCount(1), 1);
  assert.equal(getRequiredPhotoCount(10), 1);
  assert.equal(getRequiredPhotoCount(11), 2);
  assert.equal(getRequiredPhotoCount(20), 2);
  assert.equal(getRequiredPhotoCount(21), 3);
  assert.equal(getRequiredPhotoCount(200), 20);
  assert.equal(getRequiredPhotoCount(2000), MAX_DLR_GROUP_PHOTOS);
});

test('isValidDlrPhotoCount allows 1..200 group photos', () => {
  assert.equal(isValidDlrPhotoCount(0), false);
  assert.equal(isValidDlrPhotoCount(1), true);
  assert.equal(isValidDlrPhotoCount(20), true);
  assert.equal(isValidDlrPhotoCount(200), true);
  assert.equal(isValidDlrPhotoCount(201), false);
});

test('roleRequiresGps enables GPS only for Subcontractor, Site Engineer, and Foreman', () => {
  assert.equal(roleRequiresGps('Subcontractor'), true);
  assert.equal(roleRequiresGps('Site Engineer'), true);
  assert.equal(roleRequiresGps('Foreman'), true);

  for (const role of [
    'System Administrator',
    'HR',
    'Planning',
    'Billing Engineer',
    'QC Engineer',
    'QS',
    'IT Employee',
    'Employee',
    'Project Manager',
    'Management',
  ] as const) {
    assert.equal(roleRequiresGps(role), false, `${role} should not require GPS`);
  }
});

test('HR_MANAGED_ROLES includes all requested staff roles and excludes System Administrator', () => {
  for (const role of [
    'Employee',
    'Subcontractor',
    'Foreman',
    'Site Engineer',
    'Planning',
    'Billing Engineer',
    'QC Engineer',
    'QS',
    'HR',
    'IT Employee',
  ] as const) {
    assert.ok(HR_MANAGED_ROLES.includes(role), `HR should manage ${role}`);
  }
  assert.ok(!HR_MANAGED_ROLES.includes('System Administrator' as never));
});
