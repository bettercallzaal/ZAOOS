'use client';

import { useEffect, useState } from 'react';
import { matchPeople, type People } from './people';

const NOBODY = matchPeople([], []);
// Every Fractals view needs the same people, so they are asked for once.
let asked: Promise<People> | null = null;

async function load(): Promise<People> {
  const get = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return res.json();
  };
  const [directory, board] = await Promise.all([
    get('/api/members/directory?limit=300&sort=name'),
    get('/api/respect/leaderboard'),
  ]);
  return matchPeople(directory.members ?? [], board.leaderboard ?? []);
}

/** Pictures and names for the people in Fractals. Until they arrive, or if they fail, no faces. */
export function usePeople(): People {
  const [people, setPeople] = useState<People>(NOBODY);

  useEffect(() => {
    let here = true;
    asked ??= load();
    asked
      .then((found) => here && setPeople(found))
      .catch(() => {
        asked = null;
      });
    return () => {
      here = false;
    };
  }, []);

  return people;
}
