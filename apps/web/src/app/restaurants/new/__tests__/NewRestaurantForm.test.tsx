import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * The form's job is to get a new place into a scan without splitting an
 * existing restaurant in two: a likely duplicate must stop and ask, and
 * only an explicit "add it anyway" sends force.
 */

const mockCreate = vi.fn();
const mockBrand = vi.fn();
vi.mock('../../../../lib/cities', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../lib/cities')>()),
  createRestaurant: (input: unknown) => mockCreate(input),
  brandRestaurant: (slug: string, images: unknown) => mockBrand(slug, images),
}));

const mockRead = vi.fn();
const mockAddCity = vi.fn();
vi.mock('../../../../lib/restaurant-photos', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../lib/restaurant-photos')>()),
  readRestaurantPhotos: (files: File[]) => mockRead(files),
  addCity: (printed: unknown) => mockAddCity(printed),
}));

const mockStartScan = vi.fn();
vi.mock('../../../../lib/scans', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../lib/scans')>()),
  startScan: (restaurant: string, source: unknown) => mockStartScan(restaurant, source),
}));

vi.mock('../../../../lib/shrink-image', () => ({
  MAX_UPLOAD_BYTES: 4 * 1024 * 1024,
  shrinkForUpload: async (file: File) => file,
  tooLargeToUpload: (file: File) => file.size > 4 * 1024 * 1024,
}));

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }));

import { NewRestaurantForm } from '../_NewRestaurantForm';
import { NotSignedInError } from '../../../../lib/chat';

const SLC = {
  id: 'c1',
  slug: 'salt-lake-city',
  name: 'Salt Lake City',
  region: 'Utah',
  country: 'US',
};
const DURANGO = { id: 'c2', slug: 'durango', name: 'Durango', region: 'Colorado', country: 'US' };

function fill(name: string) {
  fireEvent.change(screen.getByTestId('new-restaurant-city'), {
    target: { value: 'salt-lake-city' },
  });
  fireEvent.change(screen.getByTestId('new-restaurant-name'), { target: { value: name } });
  fireEvent.submit(screen.getByTestId('new-restaurant-form'));
}

beforeEach(() => {
  mockCreate.mockReset();
  mockBrand.mockReset();
  mockPush.mockReset();
  mockRead.mockReset();
  mockAddCity.mockReset();
  mockStartScan.mockReset();
  // jsdom has no object URLs; add the two statics without replacing the
  // URL constructor itself.
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

const created = {
  kind: 'created',
  slug: 'red-iguana',
  web_path: '/restaurants/usa/utah/salt-lake-city/red-iguana',
};

async function pickLogo() {
  const file = new File(['x'], 'logo.png', { type: 'image/png' });
  fireEvent.change(screen.getByTestId('new-restaurant-logo-input'), { target: { files: [file] } });
  await waitFor(() =>
    expect(screen.getByTestId('new-restaurant-logo-preview')).toBeInTheDocument(),
  );
  return file;
}

describe('NewRestaurantForm', () => {
  it('creates the restaurant in the chosen city and goes straight to its scan', async () => {
    mockCreate.mockResolvedValue({
      kind: 'created',
      slug: 'red-iguana',
      web_path: '/restaurants/usa/utah/salt-lake-city/red-iguana',
    });
    render(<NewRestaurantForm cities={[DURANGO, SLC]} />);

    fill('Red Iguana');

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith('/restaurants/usa/utah/salt-lake-city/red-iguana/scan'),
    );
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Red Iguana', city_slug: 'salt-lake-city', force: false }),
    );
  });

  // The images ride the same branding door the owner uses, after the
  // restaurant exists (its creator may brand it while it is a draft), so
  // the form's job is to send them for the right slug before moving on.
  it('uploads a picked logo for the new restaurant before going to its scan', async () => {
    mockCreate.mockResolvedValue(created);
    mockBrand.mockResolvedValue(undefined);
    render(<NewRestaurantForm cities={[SLC]} />);

    const file = await pickLogo();
    fill('Red Iguana');

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith('/restaurants/usa/utah/salt-lake-city/red-iguana/scan'),
    );
    expect(mockBrand).toHaveBeenCalledWith('red-iguana', { logo: file, banner: null });
  });

  // Two files that each pass the per-file check can exceed the web
  // server's body cap together; they go as two requests, one per image.
  it('uploads the logo and banner separately when together they exceed the body cap', async () => {
    mockCreate.mockResolvedValue(created);
    mockBrand.mockResolvedValue(undefined);
    render(<NewRestaurantForm cities={[SLC]} />);

    const big = (name: string) =>
      new File([new Uint8Array(3 * 1024 * 1024)], name, { type: 'image/jpeg' });
    const logo = big('logo.jpg');
    const banner = big('banner.jpg');
    fireEvent.change(screen.getByTestId('new-restaurant-logo-input'), {
      target: { files: [logo] },
    });
    fireEvent.change(screen.getByTestId('new-restaurant-banner-input'), {
      target: { files: [banner] },
    });
    await waitFor(() =>
      expect(screen.getByTestId('new-restaurant-banner-preview')).toBeInTheDocument(),
    );
    fill('Red Iguana');

    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    expect(mockBrand).toHaveBeenCalledTimes(2);
    expect(mockBrand).toHaveBeenNthCalledWith(1, 'red-iguana', { logo });
    expect(mockBrand).toHaveBeenNthCalledWith(2, 'red-iguana', { banner });
  });

  it('keeps a lapsed session out of the login round trip once the restaurant exists', async () => {
    mockCreate.mockResolvedValue(created);
    mockBrand.mockRejectedValue(new NotSignedInError());
    render(<NewRestaurantForm cities={[SLC]} />);

    await pickLogo();
    fill('Red Iguana');

    await waitFor(() =>
      expect(screen.getByTestId('new-restaurant-branding-failed')).toBeInTheDocument(),
    );
    expect(mockPush).not.toHaveBeenCalled();

    // Enter in a field after the failure goes on to the scan, not back
    // through create.
    fireEvent.submit(screen.getByTestId('new-restaurant-form'));
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith('/restaurants/usa/utah/salt-lake-city/red-iguana/scan'),
    );
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('sends nothing to the branding door when no image was picked', async () => {
    mockCreate.mockResolvedValue(created);
    render(<NewRestaurantForm cities={[SLC]} />);

    fill('Red Iguana');

    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    expect(mockBrand).not.toHaveBeenCalled();
  });

  // A retry would trip the duplicate check on the restaurant that now
  // exists, so a failed image save offers the scan instead of an error.
  it('offers the scan link when the restaurant was added but its images did not save', async () => {
    mockCreate.mockResolvedValue(created);
    mockBrand.mockRejectedValue(new Error('too big'));
    render(<NewRestaurantForm cities={[SLC]} />);

    await pickLogo();
    fill('Red Iguana');

    await waitFor(() =>
      expect(screen.getByTestId('new-restaurant-branding-failed')).toBeInTheDocument(),
    );
    expect(screen.getByTestId('new-restaurant-continue')).toHaveAttribute(
      'href',
      '/restaurants/usa/utah/salt-lake-city/red-iguana/scan',
    );
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('stops on a likely duplicate and only forces after the user says none match', async () => {
    mockCreate.mockResolvedValueOnce({
      kind: 'duplicate',
      candidates: [
        { id: 'r1', slug: 'red-iguana', name: 'Red Iguana', status: 'published', street: null },
      ],
    });
    render(<NewRestaurantForm cities={[DURANGO, SLC]} />);

    fill('Red Iguana 2');

    await screen.findByTestId('new-restaurant-duplicates');
    expect(mockPush).not.toHaveBeenCalled();

    mockCreate.mockResolvedValueOnce({
      kind: 'created',
      slug: 'red-iguana-2',
      web_path: '/restaurants/usa/utah/salt-lake-city/red-iguana-2',
    });
    fireEvent.click(screen.getByTestId('new-restaurant-force'));

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(
        '/restaurants/usa/utah/salt-lake-city/red-iguana-2/scan',
      ),
    );
    expect(mockCreate).toHaveBeenLastCalledWith(expect.objectContaining({ force: true }));
  });

  // Another user's draft can't be scanned by this user, so linking to its
  // scan would dead-end; it is named, not linked.
  it("names someone else's draft without linking to a scan they can't run", async () => {
    mockCreate.mockResolvedValueOnce({
      kind: 'duplicate',
      candidates: [
        {
          id: 'r1',
          slug: 'red-iguana',
          name: 'Red Iguana',
          status: 'draft',
          street: null,
          scannable: false,
        },
        {
          id: 'r2',
          slug: 'red-iguana-2',
          name: 'Red Iguana 2',
          status: 'draft',
          street: null,
          scannable: true,
        },
      ],
    });
    render(<NewRestaurantForm cities={[DURANGO, SLC]} />);

    fill('Red Iguana');

    const [theirs, mine] = await screen.findAllByTestId('new-restaurant-candidate');
    expect(theirs!.querySelector('a')).toBeNull();
    expect(theirs).toHaveTextContent('someone is already adding this one');
    expect(mine!.querySelector('a')).toHaveAttribute('href', '/restaurants/red-iguana-2/scan');
  });

  it('sends an expired session back to login instead of showing an error', async () => {
    mockCreate.mockRejectedValue(new NotSignedInError());
    render(<NewRestaurantForm cities={[DURANGO, SLC]} />);

    fill('Red Iguana');

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/login?next=%2Frestaurants%2Fnew'));
    expect(screen.queryByTestId('new-restaurant-error')).toBeNull();
  });

  // A failed load must not read as "no cities": that would tell someone
  // their city isn't covered when the API just hiccupped.
  it('tells a failed city load apart from an empty list', () => {
    const { unmount } = render(<NewRestaurantForm cities={[]} loadFailed />);
    expect(screen.getByTestId('new-restaurant-load-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('new-restaurant-no-cities')).toBeNull();
    unmount();

    render(<NewRestaurantForm cities={[]} />);
    expect(screen.getByTestId('new-restaurant-no-cities')).toBeInTheDocument();
  });

  // Candidates belong to the name that was submitted; editing it while the
  // check is in flight would let "add anyway" force a different place.
  it('locks the fields while a submit is in flight', async () => {
    let resolve!: (v: unknown) => void;
    mockCreate.mockReturnValue(new Promise((r) => (resolve = r)));
    render(<NewRestaurantForm cities={[DURANGO, SLC]} />);

    fill('Red Iguana');

    expect(screen.getByTestId('new-restaurant-name')).toBeDisabled();
    expect(screen.getByTestId('new-restaurant-city')).toBeDisabled();
    resolve({ kind: 'duplicate', candidates: [] });
    await waitFor(() => expect(screen.getByTestId('new-restaurant-name')).not.toBeDisabled());
  });

  it('preselects the only city when there is just one', () => {
    render(<NewRestaurantForm cities={[SLC]} />);
    expect((screen.getByTestId('new-restaurant-city') as HTMLSelectElement).value).toBe(
      'salt-lake-city',
    );
  });

  /**
   * Photo-first: the read only fills the fields. The person still checks
   * them and presses the button, because everything read is what a
   * stranger printed on a sign.
   */
  describe('starting from a photo', () => {
    const read = (over: Record<string, unknown> = {}) => ({
      restaurant: {
        name: 'Red Iguana',
        street: '736 W North Temple',
        postal_code: '84116',
        phone: null,
        website: null,
      },
      city: {
        covered: true,
        ambiguous: false,
        city: SLC,
        printed: { name: 'Salt Lake City', region: 'UT', country: 'US' },
      },
      photos: [
        { attachment_id: 'att-sign', kind: 'storefront' },
        { attachment_id: 'att-menu', kind: 'menu' },
      ],
      ...over,
    });

    async function pickPhotos(count = 2) {
      const files = Array.from(
        { length: count },
        (_, i) => new File(['x'], `photo-${i}.jpg`, { type: 'image/jpeg' }),
      );
      fireEvent.change(screen.getByTestId('new-restaurant-photo-input'), { target: { files } });
      return files;
    }

    it('fills the form from the photos without creating anything', async () => {
      mockRead.mockResolvedValue(read());
      render(<NewRestaurantForm cities={[SLC, DURANGO]} />);

      const files = await pickPhotos();

      await waitFor(() =>
        expect(screen.getByTestId('new-restaurant-name')).toHaveValue('Red Iguana'),
      );
      expect(mockRead).toHaveBeenCalledWith(files);
      expect(screen.getByTestId('new-restaurant-street')).toHaveValue('736 W North Temple');
      expect(screen.getByTestId('new-restaurant-postal')).toHaveValue('84116');
      expect(screen.getByTestId('new-restaurant-city')).toHaveValue('salt-lake-city');
      expect(mockCreate).not.toHaveBeenCalled();
    });

    it('scans the menu photos it already holds and lands on the running scan', async () => {
      mockRead.mockResolvedValue(read());
      mockCreate.mockResolvedValue(created);
      mockStartScan.mockResolvedValue({ scan_id: 'scan-1' });
      render(<NewRestaurantForm cities={[SLC, DURANGO]} />);
      await pickPhotos();
      await waitFor(() =>
        expect(screen.getByTestId('new-restaurant-name')).toHaveValue('Red Iguana'),
      );

      fireEvent.submit(screen.getByTestId('new-restaurant-form'));

      await waitFor(() =>
        expect(mockPush).toHaveBeenCalledWith(`${created.web_path}/scan?scan=scan-1`),
      );
      // Only the menu page: a storefront has no dishes on it.
      expect(mockStartScan).toHaveBeenCalledWith('red-iguana', { attachmentIds: ['att-menu'] });
    });

    it('still reaches the scan page when the scan cannot start', async () => {
      mockRead.mockResolvedValue(read());
      mockCreate.mockResolvedValue(created);
      mockStartScan.mockRejectedValue(new Error('quota'));
      render(<NewRestaurantForm cities={[SLC, DURANGO]} />);
      await pickPhotos();
      await waitFor(() =>
        expect(screen.getByTestId('new-restaurant-name')).toHaveValue('Red Iguana'),
      );

      fireEvent.submit(screen.getByTestId('new-restaurant-form'));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${created.web_path}/scan`));
    });

    it('offers to add a city we do not cover, and drops a city picked earlier', async () => {
      const moab = { id: 'c3', slug: 'moab', name: 'Moab', region: 'Utah', country: 'US' };
      mockRead.mockResolvedValue(
        read({
          city: {
            covered: false,
            ambiguous: false,
            city: null,
            printed: { name: 'MOAB', region: 'UT', country: 'US' },
          },
        }),
      );
      mockAddCity.mockResolvedValue(moab);
      render(<NewRestaurantForm cities={[SLC, DURANGO]} />);
      fireEvent.change(screen.getByTestId('new-restaurant-city'), {
        target: { value: 'durango' },
      });

      await pickPhotos();

      await waitFor(() =>
        expect(screen.getByTestId('new-restaurant-uncovered-city')).toHaveTextContent('Moab, UT'),
      );
      // The sign shouted; the city's permanent name should not.
      expect(screen.getByTestId('new-restaurant-uncovered-name')).toHaveValue('Moab');
      // Not filed under Durango because that was selected before the read.
      expect(screen.getByTestId('new-restaurant-city')).toHaveValue('');

      fireEvent.click(screen.getByTestId('new-restaurant-add-city'));

      await waitFor(() => expect(screen.getByTestId('new-restaurant-city')).toHaveValue('moab'));
      expect(mockAddCity).toHaveBeenCalledWith({ name: 'Moab', region: 'UT', country: 'US' });
      expect(screen.queryByTestId('new-restaurant-uncovered-city')).not.toBeInTheDocument();
    });

    it('lets the person drop the menu photos, so a renamed place is not scanned with them', async () => {
      mockRead.mockResolvedValue(read());
      mockCreate.mockResolvedValue(created);
      render(<NewRestaurantForm cities={[SLC, DURANGO]} />);
      await pickPhotos();
      await waitFor(() =>
        expect(screen.getByTestId('new-restaurant-menu-photos')).toHaveTextContent(
          'Your menu photo will be scanned',
        ),
      );

      fireEvent.click(screen.getByTestId('new-restaurant-menu-photos-drop'));
      fireEvent.submit(screen.getByTestId('new-restaurant-form'));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${created.web_path}/scan`));
      expect(mockStartScan).not.toHaveBeenCalled();
    });

    it('does not mix two restaurants when different photos are read next', async () => {
      mockRead.mockResolvedValueOnce(read());
      render(<NewRestaurantForm cities={[SLC, DURANGO]} />);
      await pickPhotos();
      await waitFor(() =>
        expect(screen.getByTestId('new-restaurant-street')).toHaveValue('736 W North Temple'),
      );

      // A storefront somewhere else: a name and nothing more.
      mockRead.mockResolvedValueOnce(
        read({
          restaurant: {
            name: 'Ore House',
            street: null,
            postal_code: null,
            phone: null,
            website: null,
          },
          city: { covered: false, ambiguous: false, city: null, printed: null },
          photos: [{ attachment_id: 'att-front', kind: 'storefront' }],
        }),
      );
      await pickPhotos(1);

      await waitFor(() =>
        expect(screen.getByTestId('new-restaurant-name')).toHaveValue('Ore House'),
      );
      expect(screen.getByTestId('new-restaurant-street')).toHaveValue('');
      expect(screen.getByTestId('new-restaurant-postal')).toHaveValue('');
      expect(screen.getByTestId('new-restaurant-city')).toHaveValue('');
      expect(screen.queryByTestId('new-restaurant-menu-photos')).not.toBeInTheDocument();
    });

    it('keeps what the person typed when a read cannot see that field', async () => {
      mockRead.mockResolvedValue(
        read({
          restaurant: {
            name: 'Ore House',
            street: null,
            postal_code: null,
            phone: null,
            website: null,
          },
          city: { covered: false, ambiguous: false, city: null, printed: null },
        }),
      );
      render(<NewRestaurantForm cities={[SLC, DURANGO]} />);
      fireEvent.change(screen.getByTestId('new-restaurant-city'), { target: { value: 'durango' } });
      fireEvent.change(screen.getByTestId('new-restaurant-street'), {
        target: { value: '147 E College Dr' },
      });

      await pickPhotos(1);

      await waitFor(() =>
        expect(screen.getByTestId('new-restaurant-name')).toHaveValue('Ore House'),
      );
      expect(screen.getByTestId('new-restaurant-street')).toHaveValue('147 E College Dr');
      expect(screen.getByTestId('new-restaurant-city')).toHaveValue('durango');
    });

    it('asks the person to pick when the printed name fits two cities, and offers no add', async () => {
      mockRead.mockResolvedValue(
        read({
          city: {
            covered: false,
            ambiguous: true,
            city: null,
            printed: { name: 'Springfield', region: null, country: null },
          },
        }),
      );
      render(<NewRestaurantForm cities={[SLC, DURANGO]} />);

      await pickPhotos();

      await waitFor(() =>
        expect(screen.getByTestId('new-restaurant-ambiguous-city')).toBeInTheDocument(),
      );
      expect(screen.queryByTestId('new-restaurant-uncovered-city')).not.toBeInTheDocument();
    });

    it('cannot be submitted while a read is still running', async () => {
      let finish: (value: unknown) => void = () => {};
      mockRead.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      render(<NewRestaurantForm cities={[SLC, DURANGO]} />);
      fireEvent.change(screen.getByTestId('new-restaurant-city'), {
        target: { value: 'salt-lake-city' },
      });
      fireEvent.change(screen.getByTestId('new-restaurant-name'), { target: { value: 'Typed' } });

      await pickPhotos();

      await waitFor(() => expect(screen.getByTestId('new-restaurant-submit')).toBeDisabled());
      fireEvent.submit(screen.getByTestId('new-restaurant-form'));
      expect(mockCreate).not.toHaveBeenCalled();

      finish(read());
      await waitFor(() => expect(screen.getByTestId('new-restaurant-submit')).toBeEnabled());
    });

    it("shows the API's sentence when a read is refused, and fills nothing", async () => {
      const { PhotoReadError } = await import('../../../../lib/restaurant-photos');
      mockRead.mockRejectedValue(
        new PhotoReadError('Your account can no longer add places.', 'contributions_locked'),
      );
      render(<NewRestaurantForm cities={[SLC, DURANGO]} />);

      await pickPhotos();

      await waitFor(() =>
        expect(screen.getByTestId('new-restaurant-photo-error')).toHaveTextContent(
          'Your account can no longer add places.',
        ),
      );
      expect(screen.getByTestId('new-restaurant-name')).toHaveValue('');
    });

    it('refuses more photos than one read takes, before uploading any', async () => {
      render(<NewRestaurantForm cities={[SLC, DURANGO]} />);

      await pickPhotos(7);

      expect(screen.getByTestId('new-restaurant-photo-error')).toHaveTextContent('up to 6');
      expect(mockRead).not.toHaveBeenCalled();
    });

    it('is not offered to a guest', () => {
      render(<NewRestaurantForm cities={[SLC, DURANGO]} guest />);

      expect(screen.queryByTestId('new-restaurant-photo-start')).not.toBeInTheDocument();
    });
  });
});
