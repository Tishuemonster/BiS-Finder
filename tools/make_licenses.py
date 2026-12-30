"""Writes site/licenses.txt: every license notice that must travel with the website.

Usage: python make_licenses.py SIMC_FOLDER EMSCRIPTEN_FOLDER
SIMC_FOLDER is the SimulationCraft source, EMSCRIPTEN_FOLDER is the build tool (the folder with "system" in it).
Run it again whenever the SimC or Emscripten version changes, and check that the list below is still complete.
"""
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent.parent
if len(sys.argv) != 3:
    sys.exit(__doc__)
SIMC = pathlib.Path(sys.argv[1])
EMSCRIPTEN = pathlib.Path(sys.argv[2])
LIBS = SIMC / "engine" / "lib"
SYSTEM = EMSCRIPTEN / "system" / "lib"


def read(path):
    return path.read_text(encoding="utf-8").strip()


MIT = read(SIMC / "LICENSE.MIT")
BOOST = read(SIMC / "LICENSE.BOOST")

INTRO = """BiS Finder: licenses

BiS Finder is free software under the GNU General Public License, version 3. It comes with no warranty.
Source code, and the script that builds SimulationCraft for browsers: https://github.com/Tishuemonster/BiS-Finder
SimulationCraft source code: https://github.com/simulationcraft/simc (the exact version is in the README)

World of Warcraft and Blizzard Entertainment are trademarks or registered trademarks of Blizzard Entertainment, Inc.,
in the U.S. and/or other countries. This is an unofficial fan project, not connected to Blizzard Entertainment."""

CARTER = """The Gaussian random numbers in SimulationCraft use code adapted from boxmuller.c:

(c) Copyright 1994, Everett F. Carter Jr.
Permission is granted by the author to use this software for any application provided this copyright notice is preserved."""

# (title, text)
SECTIONS = [
    ("BiS Finder and SimulationCraft: GNU General Public License, version 3", read(SIMC / "COPYING")),
    ("Barlow font", read(HERE / "licenses" / "Barlow-OFL.txt")),
    ("Grenze font", read(HERE / "licenses" / "Grenze-OFL.txt")),
    ("Inside SimulationCraft: random numbers", CARTER),
    ("Inside SimulationCraft: fmt", read(LIBS / "fmt" / "LICENSE")),
    ("Inside SimulationCraft: RapidJSON",
     "Copyright (C) 2015 THL A29 Limited, a Tencent company, and Milo Yip. All rights reserved.\n\n" + MIT),
    ("Inside SimulationCraft: RapidXml", "Copyright (C) 2006, 2009 Marcin Kalicinski\n\n" + BOOST),
    ("Inside SimulationCraft: tcb span", "Copyright Tristan Brindle 2018.\n\n" + BOOST),
    ("Inside SimulationCraft: utf8-cpp", read(LIBS / "utf8-cpp" / "LICENSE")),
    ("Inside SimulationCraft: utf8.h", read(SIMC / "LICENSE.UNLICENSE")),
    ("Inside SimulationCraft: cpp-semver", "Copyright (c) 2018 Cas Perl\n\n" + MIT),
    ("Added by the build tool: Emscripten", read(EMSCRIPTEN / "LICENSE")),
    ("Added by the build tool: mimalloc", read(SYSTEM / "mimalloc" / "LICENSE")),
    ("Added by the build tool: musl", read(SYSTEM / "libc" / "musl" / "COPYRIGHT")),
    ("Added by the build tool: LLVM libc++", read(SYSTEM / "libcxx" / "LICENSE.TXT")),
    ("Added by the build tool: LLVM libc++abi", read(SYSTEM / "libcxxabi" / "LICENSE.TXT")),
    ("Added by the build tool: LLVM libunwind", read(SYSTEM / "libunwind" / "LICENSE.TXT")),
    ("Added by the build tool: LLVM compiler-rt", read(SYSTEM / "compiler-rt" / "LICENSE.TXT")),
]

LINE = "=" * 100
contents = "\n".join(f"  {number}. {title}" for number, (title, _) in enumerate(SECTIONS, 1))
parts = [INTRO, "Contents\n" + contents]
for number, (title, text) in enumerate(SECTIONS, 1):
    parts.append(f"{LINE}\n{number}. {title}\n{LINE}\n\n{text}")
(HERE / "site" / "licenses.txt").write_text("\n\n".join(parts) + "\n", encoding="utf-8", newline="\n")
print(f"Wrote {len(SECTIONS)} notices")
