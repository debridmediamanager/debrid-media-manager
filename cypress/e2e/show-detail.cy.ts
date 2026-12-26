describe('Show Detail Page', () => {
	const authSetup = {
		onBeforeLoad(win: Cypress.AUTWindow) {
			win.localStorage.setItem('rd:accessToken', JSON.stringify('test_token'));
			win.localStorage.setItem('rd:clientId', JSON.stringify('test_client'));
			win.localStorage.setItem('rd:clientSecret', JSON.stringify('test_secret'));
			win.localStorage.setItem('rd:refreshToken', JSON.stringify('test_refresh'));
		},
	};

	beforeEach(() => {
		cy.intercept('GET', '**/rest/1.0/user', {
			statusCode: 200,
			body: {
				id: 12345,
				username: 'testuser',
				email: 'test@example.com',
				type: 'premium',
				premium: 31536000,
				expiration: '2099-12-31T23:59:59.000Z',
			},
		});

		// Mock show info API - response matches actual /api/info/show shape
		cy.intercept('GET', '**/api/info/show**', {
			statusCode: 200,
			body: {
				title: 'Breaking Bad',
				description: 'A chemistry teacher turns to manufacturing methamphetamine.',
				poster: '',
				backdrop: '',
				season_count: 5,
				season_names: ['Season 1', 'Season 2', 'Season 3', 'Season 4', 'Season 5'],
				has_specials: false,
				imdb_score: 95,
				season_episode_counts: { 1: 7, 2: 13, 3: 13, 4: 13, 5: 16 },
				trailer: '',
			},
		}).as('showInfo');
	});

	it('renders the show detail page', () => {
		// /show/[imdbid] redirects to /show/[imdbid]/1
		cy.visit('/show/tt0903747', authSetup);
		cy.wait('@showInfo');
		cy.contains('Breaking Bad').should('be.visible');
	});

	it('shows season information', () => {
		cy.visit('/show/tt0903747', authSetup);
		cy.wait('@showInfo');
		cy.contains('Season').should('be.visible');
	});

	it('displays IMDB score', () => {
		cy.visit('/show/tt0903747', authSetup);
		cy.wait('@showInfo');
		// imdb_score is 95 (0-100 scale), MediaHeader divides by 10 when >= 10
		cy.contains('9.5').should('be.visible');
	});

	it('has a Go Home link', () => {
		cy.visit('/show/tt0903747', authSetup);
		cy.wait('@showInfo');
		cy.contains('Go Home').should('be.visible').and('have.attr', 'href', '/');
	});

	// Reported on Discord, 25 Dec 2026: the results re-sorted while a release's
	// details were open, and the card holding its buttons was gone afterwards.
	it('adds a release from its info dialog once the results have moved', () => {
		cy.viewport(390, 844);
		const reported = {
			title: 'Breaking.Bad.S01.iTALiAN.MULTi.1080p.WEB.x264-MeM',
			hash: 'a'.repeat(40),
			fileSize: 25200,
		};
		const late = {
			title: 'Breaking.Bad.S01.2160p.WEB.x265-LATE',
			hash: 'b'.repeat(40),
			fileSize: 20000,
		};
		const available = (row: typeof reported, sizeMB = row.fileSize) => ({
			hash: row.hash,
			filename: row.title,
			originalFilename: row.title,
			files: [1, 2, 3, 4, 5, 6, 7].map((episode) => ({
				file_id: episode,
				path: `/${row.title}/${row.title.replace('S01', `S01E0${episode}`)}.mkv`,
				bytes: Math.round((sizeMB / 7) * 1024 * 1024),
			})),
		});
		let answerRd = () => {};
		const dialogOpen = new Promise<void>((resolve) => (answerRd = resolve));
		const magnets: string[] = [];

		cy.intercept('GET', '**/api/torrents/tv**', { body: { results: [reported, late] } });
		cy.intercept('GET', '**/api/torrents/mediainfo**', { statusCode: 404, body: {} });
		cy.intercept('POST', '**/api/availability/ad/check', {
			body: { available: [available(reported)] },
		});
		// The page sorts again when its last check is in. Real-Debrid answers once the
		// dialog is open, with files bigger than the other release was listed at.
		cy.intercept('POST', '**/api/availability/check', (request) =>
			dialogOpen.then(() => request.reply({ available: [available(late, 90000)] }))
		);
		cy.intercept({ url: /addMagnet/, middleware: true }, (request) => {
			const headers = {
				'access-control-allow-origin': String(request.headers.origin),
				'access-control-allow-headers': 'Authorization,Content-Type',
			};
			if (request.method !== 'OPTIONS') magnets.push(decodeURIComponent(request.body));
			request.reply({
				statusCode: request.method === 'OPTIONS' ? 204 : 403,
				headers,
				body: { error: 'permission_denied', error_code: 9 },
			});
		});

		cy.visit('/show/tt0903747/1', {
			onBeforeLoad(win) {
				authSetup.onBeforeLoad(win);
				win.localStorage.setItem('ad:apiKey', JSON.stringify('test_ad_key'));
			},
		});
		cy.get('.result-grid h2').first().should('contain', reported.title);
		cy.contains('.result-grid > div', reported.title)
			.contains('button', 'Complete (7/7)')
			.click();
		cy.get('#result-actions').contains('button', 'Instant AD').should('be.visible');
		cy.screenshot('info-dialog-actions', { capture: 'viewport' }).then(() => answerRd());

		cy.get('.result-grid h2').first().should('contain', late.title);
		cy.get('#result-actions').within(() => {
			for (const label of ['Instant AD', 'Cast (AD)', 'Check RD', 'Copy', 'Report'])
				cy.contains('button', label).should('be.visible');
			cy.contains('button', 'DL with RD')
				.click()
				.should(() => {
					expect(magnets.join()).to.contain(reported.hash);
				});
		});
		cy.get('#result-actions').contains('button', 'Report').click();
		cy.contains('h3', 'Report Content').should('be.visible').click();
		cy.screenshot('info-dialog-report', { capture: 'viewport' });
		cy.contains('button', 'Cancel').click();
		cy.contains('h1', reported.title).should('be.visible');
		// The dialog never outgrows a phone.
		cy.document().then((doc) => {
			expect(doc.documentElement.scrollWidth).to.be.at.most(390);
		});
		cy.get('button[aria-label="Close"]').click();
		cy.get('#result-actions').should('not.exist');
	});
});
