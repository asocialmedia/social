use contracts::promotion::{Evidence, Item};

// Caller supplies NFKC text and a preview from a validated non-shared destination.
// Pad token boundaries so a short verb cannot match inside a different word.
fn words(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 2);
    out.push(' ');
    for c in input.chars().flat_map(char::to_lowercase) {
        if matches!(c, '\u{200b}'..='\u{200d}' | '\u{feff}') {
            continue;
        }
        if c.is_alphanumeric() {
            out.push(c);
        } else if !out.ends_with(' ') {
            out.push(' ');
        }
    }
    if !out.ends_with(' ') {
        out.push(' ');
    }
    out
}

fn contains(text: &str, phrases: &[&str]) -> bool {
    phrases.iter().any(|phrase| text.contains(phrase))
}

pub fn assess(item: &Item) -> Evidence {
    if item.commentary || item.text.trim_end().ends_with(['?', '？']) {
        return Evidence::Commentary;
    }
    if item.card.is_empty() {
        return Evidence::Insufficient;
    }
    let text = words(&item.text);
    let card = words(&item.card);
    if contains(
        &text,
        &[
            " my ",
            " i ",
            " report ",
            " reported ",
            " warning ",
            " scam ",
            " spam ",
            " free support ",
            " free services ",
            " charity ",
            " nonprofit ",
            " non profit ",
            " volunteers ",
            " public notice ",
            " tutorial ",
            " open source ",
            " according to ",
            " the ad ",
            " review ",
            " criticizes ",
            " advert says ",
            " ad says ",
            " relief ",
            " servicios gratuitos ",
            " servicios públicos ",
            " bénévoles ",
            " kostenlos ",
        ],
    ) || contains(
        &card,
        &[" relief ", " charity ", " nonprofit ", " public service "],
    ) {
        return Evidence::Commentary;
    }
    let business = contains(
        &card,
        &[
            " provider ",
            " agency ",
            " company ",
            " services ",
            " consultancy ",
            " suppliers ",
            " servicios ",
            " agencia ",
            " entreprise ",
            " agence ",
            " dienstleistungen ",
        ],
    );
    if business {
        let action = contains(
            &text,
            &[
                " contact us today ",
                " contact us now ",
                " call us today ",
                " book now ",
                " request a quote ",
                " get a quote ",
                " schedule a consultation ",
                " contáctanos hoy ",
                " solicita un presupuesto ",
                " contactez nous ",
                " jetzt kontaktieren ",
            ],
        );
        let seller = contains(
            &text,
            &[
                " we provide ",
                " we offer ",
                " get personalised ",
                " get personalized ",
                " we deliver ",
                " our team offers ",
                " ofrecemos ",
                " nous proposons ",
                " wir bieten ",
            ],
        );
        let service = contains(
            &text,
            &[
                " services ",
                " solutions ",
                " consultations ",
                " packages ",
                " servicios ",
                " soluciones ",
                " dienstleistungen ",
            ],
        );
        if action && seller && service {
            return Evidence::ServiceOffer;
        }
        if contains(
            &text,
            &[" we build ", " we develop ", " we design ", " we create "],
        ) && contains(&text, &[" custom ", " tailored ", " bespoke "])
            && contains(
                &text,
                &[
                    " for businesses ",
                    " help businesses ",
                    " for clients ",
                    " for your business ",
                    " help brands ",
                    " for enterprises ",
                ],
            )
        {
            return Evidence::CustomSolution;
        }
    }
    if contains(&card, &[" best ", " top ", " leading ", " real money "])
        && contains(
            &card,
            &[
                " expert ",
                " specialist ",
                " provider ",
                " agency ",
                " play ",
            ],
        )
    {
        return Evidence::MerchantPreview;
    }
    Evidence::Insufficient
}

#[cfg(test)]
mod tests {
    use super::*;

    fn classify(text: &str, card: &str) -> Evidence {
        assess(&Item {
            key: 0,
            text: text.into(),
            card: card.into(),
            commentary: false,
        })
    }

    #[test]
    fn offers_need_both_authored_intent_and_corroboration() {
        for text in [
            "Access support services in Melbourne. Get personalised support to build life skills. Contact us today!",
            "We provide personalised support services to build independence. Con\u{200b}tact us today!",
            "Ofrecemos servicios de consultoría. ¡Contáctanos hoy!",
        ] {
            assert_eq!(classify(text, "Services provider"), Evidence::ServiceOffer);
            assert_eq!(classify(text, "Editorial blog"), Evidence::Insufficient);
        }
        assert_eq!(
            classify(
                "Is ownership easy? We build custom tokenization platforms to help businesses.",
                "Development company"
            ),
            Evidence::CustomSolution
        );
        for (body, card) in [
            (
                "What does a high white blood cell count mean? Here is an explanation.",
                "Best hematologist | Transplant specialist",
            ),
            (
                "How nutrition supports recovery during treatment",
                "Top blood cancer expert",
            ),
            (
                "Learn about card game strategies",
                "Play games online for real money",
            ),
        ] {
            assert_eq!(classify(body, card), Evidence::MerchantPreview);
        }
    }

    #[test]
    fn protect_public_notices_discussion_and_questions() {
        for text in [
            "News report: We offer support services. Contact us today!",
            "My doctor explained this. We provide support services. Contact us today!",
            "Where can I get personalised support services?",
            "We provide free support services for flood survivors. Contact us today for shelter.",
            "We build custom platforms for businesses in this open source tutorial.",
            "We provide personalised support services. Contact us today! I reported this as spam.",
            "Welcome to the last day of our summit. Here is today's schedule.",
        ] {
            assert!(matches!(
                classify(text, "Service provider company"),
                Evidence::Commentary | Evidence::Insufficient
            ));
        }
    }
}
