describe('Trakt callback', () => {
	it('explains a missing code and offers a route back', () => {
		cy.visit('/trakt/callback');
		cy.get('[role="alert"]').should('contain', 'Trakt did not return a valid sign-in code');
		cy.contains('a', 'Back to dashboard').should('have.attr', 'href', '/');
	});

	it('handles cancellation without trying to exchange a code', () => {
		cy.intercept('GET', '**/api/trakt/exchange*', { statusCode: 400 }).as('exchange');
		cy.visit('/trakt/callback?error=access_denied');
		cy.get('[role="alert"]').should('contain', 'Trakt sign-in was cancelled');
		cy.get('@exchange.all').should('have.length', 0);
	});
});
