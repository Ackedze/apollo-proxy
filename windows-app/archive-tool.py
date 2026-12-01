"""The narrow tar interface used by the Windows data loader; no host tar or locale."""
import ntpath
import os
import re
import shutil
import sys
import tarfile

MAX_FILES = 20000
MAX_FILE_BYTES = 128 * 1024 * 1024
MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024


class UnsafeArchive(Exception):
    pass


def checked_members(archive):
    members, seen, total = [], {}, 0
    for member in archive:
        name = member.name
        if name.startswith('./'):
            name = name[2:]
        name = name.rstrip('/')
        parts = name.split('/')
        if (not name or ntpath.isabs(name) or any(c in name for c in '\\:')
                or any(ord(c) < 32 for c in name)
                or any(not p or p in ('.', '..') or p.endswith((' ', '.'))
                       or re.match(r'^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)', p, re.I)
                       for p in parts)
                or not (member.isfile() or member.isdir())):
            raise UnsafeArchive()
        key = name.casefold()
        if key in seen:
            raise UnsafeArchive()
        seen[key] = member.isdir()
        if member.size < 0 or member.size > MAX_FILE_BYTES:
            raise UnsafeArchive()
        total += member.size
        members.append((member, name))
        if len(members) > MAX_FILES or total > MAX_TOTAL_BYTES:
            raise UnsafeArchive()
    if not members:
        raise tarfile.ReadError()
    for member, name in members:
        parts = name.casefold().split('/')
        if any(seen.get('/'.join(parts[:i])) is False for i in range(1, len(parts))):
            raise UnsafeArchive()
    return members


def directory(root, parts):
    current = root
    for part in parts:
        current = os.path.join(current, part)
        if os.path.lexists(current):
            if os.path.islink(current) or not os.path.isdir(current):
                raise UnsafeArchive()
        else:
            os.mkdir(current, 0o700)
    return current


def native_path(value):
    value = os.path.abspath(value)
    if os.name != 'nt' or value.startswith('\\\\?\\'):
        return value
    return '\\\\?\\UNC\\' + value[2:] if value.startswith('\\\\') else '\\\\?\\' + value


def main(args):
    if len(args) < 2 or args[0] not in ('-tf', '-tzf', '-tvf', '-tvzf', '-xzf'):
        raise ValueError()
    mode, file = args[:2]
    if mode != '-xzf' and len(args) != 2:
        raise ValueError()
    root = None
    if mode == '-xzf':
        if len(args) < 4 or args[2] != '-C' or any(
                flag not in ('--no-same-owner', '--exclude=._*', '--no-mac-metadata') for flag in args[4:]):
            raise ValueError()
        root = os.path.abspath(args[3])
        if (os.path.islink(root) or not os.path.isdir(root)
                or os.path.normcase(os.path.realpath(root)) != os.path.normcase(root)):
            raise UnsafeArchive()
        root = native_path(root)
    with tarfile.open(native_path(file), 'r:*') as archive:
        members = checked_members(archive)
        for member, name in members:
            if mode != '-xzf':
                print(('d ' if member.isdir() else '- ') + name if 'v' in mode else name)
                continue
            parts = name.split('/')
            if '--exclude=._*' in args and any(p.startswith('._') for p in parts):
                continue
            parent = directory(root, parts if member.isdir() else parts[:-1])
            if not member.isdir():
                target = os.path.join(parent, parts[-1])
                if os.path.lexists(target):
                    raise UnsafeArchive()
                fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, 'wb') as out, archive.extractfile(member) as source:
                    shutil.copyfileobj(source, out)


if __name__ == '__main__':
    try:
        main(sys.argv[1:])
    except UnsafeArchive:
        sys.stderr.write('ARCHIVE_UNSAFE\n')
        sys.exit(66)
    except (tarfile.TarError, EOFError, OSError, ValueError, UnicodeError):
        sys.stderr.write('ARCHIVE_FORMAT_OR_IO_INVALID\n')
        sys.exit(65)
