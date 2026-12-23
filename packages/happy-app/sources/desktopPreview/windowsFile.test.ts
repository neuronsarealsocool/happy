import { expect, it } from 'vitest';
import { fileLocation } from './sessionFiles';
import { windowsFileCommand } from './windowsFile';

it('resolves relative names and escaped Windows file URLs for the clipboard', () => {
    const file = { windows: true, folder: 'D:\\My Work\\GT\\', path: 'D:\\My Work\\GT\\Red car.glb' };
    expect(fileLocation('GT/Red car.glb', 'D:/My Work/')).toEqual(file);
    expect(fileLocation('file:///D:/My%20Work/GT/Red%20car.glb')).toEqual(file);
    expect(fileLocation('file:///bad%ZZ')).toBeNull();
    expect(fileLocation('../outside.glb', 'D:/My Work')).toBeNull();
});

it('keeps file names out of shell syntax and limits file actions', () => {
    const cmd = windowsFileCommand('D:/work', "D:\\work\\Matt's (GT) & $car.glb", 'open');
    expect(cmd).toMatch(/^powershell.exe -NoProfile -NonInteractive -EncodedCommand [\w+/=]+$/);
    expect(() => windowsFileCommand('D:/work', 'D:\\work\\tool.cmd', 'open')).toThrow();
    expect(() => windowsFileCommand('D:/work', 'D:\\work2\\file.pdf', 'reveal')).toThrow();
    expect(() => windowsFileCommand('D:/work', 'D:\\work\\..\\file.pdf', 'open')).toThrow();
    expect(() => windowsFileCommand('D:/work', 'D:\\work\\x.txt:file.pdf', 'open')).toThrow();
});
