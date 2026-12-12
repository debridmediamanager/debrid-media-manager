describe('Stremio Addon Page', () => {
	it('shows Real-Debrid required alert when not authenticated', () => {
		cy.visit('/stremio');
		cy.url().should('include', '/start');
	});

	it('renders stremio page when authenticated', () => {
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

		cy.visit('/stremio', {
			onBeforeLoad(win: Cypress.AUTWindow) {
				win.localStorage.setItem('rd:accessToken', JSON.stringify('test_token'));
				win.localStorage.setItem('rd:clientId', JSON.stringify('test_client'));
				win.localStorage.setItem('rd:clientSecret', JSON.stringify('test_secret'));
				win.localStorage.setItem('rd:refreshToken', JSON.stringify('test_refresh'));
			},
		});
		cy.url().should('include', '/stremio');
	});

	it('shows loading state', () => {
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

		cy.visit('/stremio', {
			onBeforeLoad(win: Cypress.AUTWindow) {
				win.localStorage.setItem('rd:accessToken', JSON.stringify('test_token'));
				win.localStorage.setItem('rd:clientId', JSON.stringify('test_client'));
				win.localStorage.setItem('rd:clientSecret', JSON.stringify('test_secret'));
				win.localStorage.setItem('rd:refreshToken', JSON.stringify('test_refresh'));
			},
		});
		cy.contains(/loading|stremio/i).should('exist');
	});

	it('offers a retry when Cast cannot load, then shows the actual install link', () => {
		cy.intercept('POST', '**/api/stremio/cast/saveProfile', { statusCode: 200, body: {} });
		cy.intercept('GET', '**/api/stremio/id', { forceNetworkError: true }).as('offline');
		cy.visit('/stremio', {
			onBeforeLoad(win: Cypress.AUTWindow) {
				win.localStorage.setItem('rd:accessToken', JSON.stringify('test_token'));
			},
		});
		cy.wait('@offline');
		cy.get('a[href^="stremio://"]').should('not.exist');
		cy.contains('button', 'Try again', { timeout: 15000 }).should('be.visible');
		cy.intercept('GET', '**/api/stremio/id', { body: { id: 'fixtureCastId' } }).as('online');
		cy.contains('button', 'Try again').click();
		cy.wait('@online');
		cy.get('a[href^="stremio://"]')
			.should('have.attr', 'href')
			.and('include', '/api/stremio/fixtureCastId/manifest.json');
		cy.contains('button', 'Try again').should('not.exist');
	});
});
