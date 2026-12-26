"""Isolate local tests on a non-input Win32 desktop. Hosted VMs use their own desktop."""
import ctypes as c
from ctypes import wintypes as w
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import uuid


class Startup(c.Structure):
    _fields_ = [('cb', w.DWORD), ('reserved', w.LPWSTR), ('desktop', w.LPWSTR),
                ('title', w.LPWSTR), ('position', w.DWORD * 7), ('flags', w.DWORD),
                ('show', w.WORD), ('reservedSize', w.WORD), ('bytes', w.LPVOID),
                ('stdin', w.HANDLE), ('stdout', w.HANDLE), ('stderr', w.HANDLE)]


class Process(c.Structure):
    _fields_ = [('process', w.HANDLE), ('thread', w.HANDLE), ('pid', w.DWORD), ('tid', w.DWORD)]


def api(lib, name, restype, *args):
    func = getattr(lib, name)
    func.restype, func.argtypes = restype, args
    return func


def run():
    os.chdir(Path(__file__).resolve().parents[3])
    user = c.WinDLL('user32', use_last_error=True)
    kernel = c.WinDLL('kernel32', use_last_error=True)
    create = api(user, 'CreateDesktopW', w.HANDLE, w.LPCWSTR, w.LPVOID, w.LPVOID, w.DWORD, w.DWORD, w.LPVOID)
    close = api(user, 'CloseDesktop', w.BOOL, w.HANDLE)
    release = api(kernel, 'CloseHandle', w.BOOL, w.HANDLE)
    launch = api(kernel, 'CreateProcessW', w.BOOL, w.LPCWSTR, w.LPWSTR, w.LPVOID, w.LPVOID,
                 w.BOOL, w.DWORD, w.LPVOID, w.LPCWSTR, c.POINTER(Startup), c.POINTER(Process))
    wait = api(kernel, 'WaitForSingleObject', w.DWORD, w.HANDLE, w.DWORD)
    result = api(kernel, 'GetExitCodeProcess', w.BOOL, w.HANDLE, c.POINTER(w.DWORD))
    session = w.DWORD()
    if api(kernel, 'ProcessIdToSessionId', w.BOOL, w.DWORD, c.POINTER(w.DWORD))(os.getpid(), c.byref(session)):
        print('QA host session id:', session.value, flush=True)
    station = c.create_unicode_buffer(256)
    needed = w.DWORD()
    get_station = api(user, 'GetProcessWindowStation', w.HANDLE)
    get_info = api(user, 'GetUserObjectInformationW', w.BOOL, w.HANDLE, c.c_int, w.LPVOID, w.DWORD, c.POINTER(w.DWORD))
    if get_info(get_station(), 2, station, c.sizeof(station), c.byref(needed)):
        print('QA host window station:', station.value, flush=True)
    node = shutil.which('node')
    args = [node, 'node_modules/vitest/vitest.mjs', 'run', '--config',
            'vitest.e2e.config.ts', 'apps/studio-desktop']
    if os.environ.get('GITHUB_ACTIONS') == 'true' and os.environ.get('RUNNER_ENVIRONMENT') == 'github-hosted':
        get_thread_desktop = api(user, 'GetThreadDesktop', w.HANDLE, w.DWORD)
        get_tid = api(kernel, 'GetCurrentThreadId', w.DWORD)
        current = c.create_unicode_buffer(256)
        if not get_info(get_thread_desktop(get_tid()), 2, current, c.sizeof(current), c.byref(needed)):
            raise c.WinError(c.get_last_error())
        desktop_name = current.value or 'Default'
        print('QA host desktop (GitHub Actions VM):', desktop_name, flush=True)
        env = dict(os.environ, REBUG_QA_DESKTOP='gha:' + desktop_name)
        proc = subprocess.run(args, env=env, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        sys.stdout.buffer.write(proc.stdout)
        if proc.stdout and not proc.stdout.endswith(b'\n'):
            sys.stdout.buffer.write(b'\n')
        sys.stdout.buffer.flush()
        return proc.returncode
    name = 'ReBugQA-' + uuid.uuid4().hex
    desktop = create(name, None, None, 0, 0x01FF, None)
    if not desktop:
        raise c.WinError(c.get_last_error())
    try:
        os.environ['REBUG_QA_DESKTOP'] = name
        cmd = c.create_unicode_buffer(subprocess.list2cmdline(args))
        startup = Startup(cb=c.sizeof(Startup), desktop=name, flags=0x100)
        process = Process()
        import msvcrt
        with tempfile.TemporaryFile() as output, open(os.devnull,'rb') as empty:
            startup.stdout = startup.stderr = msvcrt.get_osfhandle(output.fileno())
            startup.stdin = msvcrt.get_osfhandle(empty.fileno())
            for handle in (startup.stdout, startup.stdin):
                os.set_handle_inheritable(handle, True)
            if not launch(node, cmd, None, None, True, 0x08000000, None, None, c.byref(startup), c.byref(process)):
                raise c.WinError(c.get_last_error())
            release(process.thread)
            try:
                code = w.DWORD()
                if wait(process.process, 0xffffffff) != 0 or not result(process.process, c.byref(code)):
                    raise c.WinError(c.get_last_error())
                output.seek(0)
                data = output.read()
                sys.stdout.buffer.write(data)
                if data and not data.endswith(b'\n'):
                    sys.stdout.buffer.write(b'\n')
                sys.stdout.buffer.flush()
                return code.value
            finally:
                release(process.process)
    finally:
        close(desktop)


if __name__ == '__main__':
    raise SystemExit(run())
