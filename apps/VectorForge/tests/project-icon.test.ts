// The .reg file that gives project files their icon.
import { describe, expect, it } from 'vitest';
import { iconReg } from '../src/io/project-icon';

describe('project file icon', () => {
  it('escapes the path for the registry file', () => {
    const t = iconReg('C:\\Users\\Zoë\\AppData\\Roaming\\VectorForge\\project-file.ico');
    expect(t.startsWith('Windows Registry Editor Version 5.00\r\n')).toBe(true);
    expect(t).toContain('[HKEY_CURRENT_USER\\Software\\Classes\\VectorForge.vforge\\DefaultIcon]');
    expect(t).toContain('@="C:\\\\Users\\\\Zoë\\\\AppData\\\\Roaming\\\\VectorForge\\\\project-file.ico"');
  });
});
