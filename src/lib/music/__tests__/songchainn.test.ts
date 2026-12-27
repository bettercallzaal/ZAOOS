import { describe, expect, it } from 'vitest';
import { verifiedTracks } from '../songchainn';

const song = (
  id: string,
  slug: string,
  audio: string | null = `https://cdn.example/${id}.mp3`,
) => ({
  id,
  title: `Song ${id}`,
  artist: slug.toUpperCase(),
  artist_slug: slug,
  audio_url: audio,
  artwork: null,
  page_url: `https://songchainn.com/${slug}/song-${id}`,
});

const artists = {
  artists: [
    { slug: 'faith', verified: true },
    { slug: 'someone', verified: false },
  ],
};

describe('verifiedTracks', () => {
  it('keeps only verified artists, credited and linked to their song page', () => {
    const tracks = verifiedTracks(
      { songs: [song('1', 'faith'), song('2', 'someone'), song('3', 'not-listed')] },
      artists,
    );
    expect(tracks).toEqual([
      {
        id: 'songchainn-1',
        title: 'Song 1',
        artist: 'FAITH',
        artworkUrl: '',
        streamUrl: 'https://cdn.example/1.mp3',
        url: 'https://songchainn.com/faith/song-1',
        duration: 0,
      },
    ]);
  });

  it('skips songs with no safe audio and the same file twice', () => {
    const tracks = verifiedTracks(
      {
        songs: [
          song('1', 'faith', 'https://cdn.example/same.mp3'),
          song('2', 'faith', 'https://cdn.example/same.mp3'),
          song('3', 'faith', null),
          song('4', 'faith', 'http://cdn.example/4.mp3'),
        ],
      },
      artists,
    );
    expect(tracks.map((t) => t.id)).toEqual(['songchainn-1']);
  });

  it('plays nobody when the artist list is empty', () => {
    expect(verifiedTracks({ songs: [song('1', 'faith')] }, {})).toEqual([]);
  });
});
